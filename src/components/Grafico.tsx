// El gráfico: velas sobre Lightweight Charts v5 (el motor del propio TradingView).
//
// Claves del comportamiento:
//  · El histórico se pinta con setData SOLO cuando cambia la temporalidad o el símbolo.
//  · La vela en vivo entra con update(), que NO toca la vista: por eso el gráfico ya no
//    te devuelve al presente mientras lo mueves.
//  · El arrastre con el botón izquierdo y la rueda van explícitos, con inercia.
//  · Las pausas del mercado se dibujan como huecos reales (whitespace) en los saltos del dato.

import { useCallback, useEffect, useRef } from 'react'
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  createChart,
  type CandlestickData,
  type IChartApi,
  type ISeriesApi,
  type Time,
  type UTCTimestamp,
  type WhitespaceData,
} from 'lightweight-charts'
import { segundosDe, type Temporalidad, type Vela } from '../lib/velas'
import { UNA_PUNTA, NIVELES_FIB, nuevoId, precioDeNivelFibonacci, type Ancla, type Dibujo, type Herramienta } from '../lib/dibujos'
import { DibujosPrimitive, manejadores, segundosPorVela, type Punto } from './dibujosPrimitive'

export type Tema = 'oscuro' | 'claro'

/** El color de los dibujos lo pone el tema: blancos en el gráfico negro, negros en el blanco. */
export function colorDeDibujo(tema: Tema): string {
  return tema === 'oscuro' ? '#ffffff' : '#000000'
}

interface GraficoProps {
  velas: Vela[]
  /** Vela que se está formando: se pega con update(), sin mover la vista. */
  viva?: Vela | null
  tema: Tema
  temporalidad: Temporalidad
  /** Cambia cuando hay que reencuadrar (símbolo o temporalidad nuevos). */
  encuadre: string
  // ── Dibujos ──────────────────────────────────────────────
  dibujos: Dibujo[]
  herramienta: Herramienta
  seleccionado: string | null
  onCrear: (dibujo: Dibujo) => void
  onSeleccionar: (id: string | null) => void
  /** El clic derecho avisa aquí para dejar el modo de dibujo. */
  onSalirModo?: () => void
  /** Se llama al estirar un dibujo por sus tiradores, con la figura ya actualizada. */
  onEditar?: (dibujo: Dibujo) => void
}

const PALETAS = {
  oscuro: {
    fondo: '#0b1017',
    texto: '#c9d4e3',
    rejilla: 'rgba(120, 140, 170, 0.08)',
    borde: '#1e2836',
    cruce: 'rgba(180, 200, 225, 0.45)',
    etiqueta: '#2a3646',
    sube: '#26a69a',
    baja: '#ef5350',
    precio: 'rgba(180, 200, 225, 0.5)',
    volumenSube: 'rgba(38, 166, 154, 0.72)',
    volumenBaja: 'rgba(239, 83, 80, 0.72)',
  },
  claro: {
    fondo: '#ffffff',
    texto: '#17263d',
    rejilla: 'rgba(30, 55, 90, 0.07)',
    borde: '#e3e9ef',
    cruce: 'rgba(80, 100, 130, 0.55)',
    etiqueta: '#5a6b82',
    sube: '#089981',
    baja: '#f23645',
    precio: 'rgba(80, 100, 130, 0.6)',
    volumenSube: 'rgba(8, 153, 129, 0.68)',
    volumenBaja: 'rgba(242, 54, 69, 0.68)',
  },
} as const

/**
 * Mete huecos donde el mercado estuvo cerrado: en un salto del dato se insertan puntos sin
 * precio (whitespace), así la pausa se ve como un espacio vacío y no como un salto pegado.
 * `paso` son los segundos que dura una vela.
 *
 * Devuelve además `indices`: en qué posición del resultado quedó cada vela de entrada. Hace
 * falta porque los huecos desplazan las posiciones, y los dibujos se colocan por posición.
 */
export function conPausas(velas: Vela[], paso: number): {
  datos: (CandlestickData<UTCTimestamp> | WhitespaceData<UTCTimestamp>)[]
  indices: number[]
} {
  const datos: (CandlestickData<UTCTimestamp> | WhitespaceData<UTCTimestamp>)[] = []
  const indices: number[] = []

  velas.forEach((vela, indice) => {
    const anterior = velas[indice - 1]
    if (anterior && paso > 0) {
      const salto = vela.time - anterior.time
      if (salto > paso * 2) {
        const huecos = Math.min(Math.max(Math.round(salto / paso / 20), 1), 8)
        for (let hueco = 1; hueco <= huecos; hueco++) {
          const t = Math.round(anterior.time + (salto * hueco) / (huecos + 1))
          const redondeado = Math.round(t / paso) * paso
          if (redondeado > anterior.time && redondeado < vela.time) {
            datos.push({ time: redondeado as UTCTimestamp })
          }
        }
      }
    }
    indices.push(datos.length)
    datos.push({
      time: vela.time as UTCTimestamp,
      open: vela.open,
      high: vela.high,
      low: vela.low,
      close: vela.close,
    })
  })

  return { datos, indices }
}

export function Grafico({
  velas,
  viva,
  tema,
  temporalidad,
  encuadre,
  dibujos,
  herramienta,
  seleccionado,
  onCrear,
  onSeleccionar,
  onSalirModo,
  onEditar,
}: GraficoProps) {
  const contenedor = useRef<HTMLDivElement | null>(null)
  const chart = useRef<IChartApi | null>(null)
  const serieVelas = useRef<ISeriesApi<'Candlestick'> | null>(null)
  const serieVolumen = useRef<ISeriesApi<'Histogram'> | null>(null)
  const ultimaPintada = useRef<number | null>(null)
  const temaActual = useRef<Tema>(tema)
  /** Cuando el usuario mueve la escala a mano, la automática se apaga (como en TradingView). */
  const escalaManual = useRef(false)
  const arrastre = useRef<{ x: number; y: number } | null>(null)
  /** Las velas pintadas: el volumen las necesita para volver a pintarse al cambiar de tema. */
  const velasActuales = useRef<Vela[]>([])

  // ── Dibujos ─────────────────────────────────────────────
  const primitivaDibujos = useRef<DibujosPrimitive | null>(null)
  /** El dibujo que se está trazando (se pinta, pero no se guarda hasta soltar el mouse). */
  const borrador = useRef<Dibujo | null>(null)
  const primerAncla = useRef<Ancla | null>(null)
  const tiempos = useRef<number[]>([])
  /** Posición de cada vela dentro de lo que se pintó (los huecos desplazan las posiciones). */
  const indicesSerie = useRef<number[]>([])
  const dibujosRef = useRef<Dibujo[]>(dibujos)
  const seleccionadoRef = useRef<string | null>(seleccionado)
  const herramientaRef = useRef<Herramienta>(herramienta)
  const onCrearRef = useRef(onCrear)
  const onSeleccionarRef = useRef(onSeleccionar)
  const onSalirModoRef = useRef(onSalirModo)
  const onEditarRef = useRef(onEditar)
  /** Qué tirador del dibujo elegido se está estirando. */
  const estirando = useRef<{ id: string; indice: number } | null>(null)

  onSalirModoRef.current = onSalirModo
  onEditarRef.current = onEditar

  dibujosRef.current = dibujos
  seleccionadoRef.current = seleccionado
  herramientaRef.current = herramienta
  onCrearRef.current = onCrear
  onSeleccionarRef.current = onSeleccionar

  /** Reenvía los dibujos a la primitiva (con el borrador incluido si se está trazando). */
  const refrescarDibujos = useCallback(() => {
    const primitiva = primitivaDibujos.current
    if (!primitiva) return
    const todos = borrador.current ? [...dibujosRef.current, borrador.current] : dibujosRef.current
    primitiva.setDatos(todos, seleccionadoRef.current, tiempos.current, indicesSerie.current)
  }, [])

  /** El volumen, con el color del tema actual. Se repinta cuando cambia el tema. */
  const pintarVolumen = useCallback((paleta: (typeof PALETAS)['oscuro'] | (typeof PALETAS)['claro']) => {
    const volumen$ = serieVolumen.current
    if (!volumen$) return
    volumen$.setData(
      velasActuales.current.map((vela) => ({
        time: vela.time as UTCTimestamp,
        value: vela.volume ?? 0,
        color: vela.close >= vela.open ? paleta.volumenSube : paleta.volumenBaja,
      })),
    )
  }, [])

  // 1) Crear el gráfico una sola vez.
  useEffect(() => {
    const nodo = contenedor.current
    if (!nodo) return
    const paleta = PALETAS[temaActual.current]

    const creado = createChart(nodo, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: paleta.fondo },
        textColor: paleta.texto,
        fontFamily: 'Inter, Segoe UI, sans-serif',
        attributionLogo: true,
      },
      // Fondo limpio: sin cuadrícula.
      grid: {
        vertLines: { visible: false },
        horzLines: { visible: false },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: paleta.cruce, width: 1, style: 2, labelBackgroundColor: paleta.etiqueta },
        horzLine: { color: paleta.cruce, width: 1, style: 2, labelBackgroundColor: paleta.etiqueta },
      },
      rightPriceScale: {
        borderColor: paleta.borde,
        scaleMargins: { top: 0.08, bottom: 0.24 },
      },
      timeScale: {
        borderColor: paleta.borde,
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 8,
        barSpacing: 6,
        // El tope es ~5.000 velas dibujadas, igual que TradingView (su plan básico lo dice en
        // pantalla: "Tiene un límite de 5.000 barras"). Dibujar el doble es el doble de trabajo y
        // es lo que se sentía lento. Se ve menos de golpe, pero el histórico completo sigue ahí:
        // se llega arrastrando (90.000 velas = 3 años y medio, más que sus 5.000).
        minBarSpacing: 0.3,
        // Arrastrar y escalar, como en TradingView.
        fixLeftEdge: false,
        fixRightEdge: false,
        lockVisibleTimeRangeOnResize: true,
      },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: true,
      },
      handleScale: {
        axisPressedMouseMove: { time: true, price: true },
        axisDoubleClickReset: { time: true, price: true },
        mouseWheel: true,
        pinch: true,
      },
      kineticScroll: { mouse: true, touch: true },
      localization: {
        locale: 'es-CO',
        priceFormatter: (precio: number) => precio.toFixed(2),
        // La etiqueta que sigue al mouse en el eje de tiempo: día + hora cuando estás cerca,
        // y solo el día cuando estás viendo muchos días (como TradingView). Hora del servidor.
        timeFormatter: (tiempo: Time) => {
          const segundos = typeof tiempo === 'number' ? tiempo : 0
          const fecha = new Date(segundos * 1000)
          const dias = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb']
          const meses = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
          const dos = (valor: number) => String(valor).padStart(2, '0')
          const dia = `${dias[fecha.getUTCDay()]} ${fecha.getUTCDate()} ${meses[fecha.getUTCMonth()]}`
          const cerca = (creado.timeScale().options().barSpacing ?? 6) > 2
          return cerca ? `${dia}, ${dos(fecha.getUTCHours())}:${dos(fecha.getUTCMinutes())}` : dia
        },
      },
    })

    const velas$ = creado.addSeries(CandlestickSeries, {
      upColor: paleta.sube,
      downColor: paleta.baja,
      borderUpColor: paleta.sube,
      borderDownColor: paleta.baja,
      wickUpColor: paleta.sube,
      wickDownColor: paleta.baja,
      priceLineWidth: 1,
      priceLineColor: paleta.precio,
    })

    const volumen$ = creado.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: '',
      priceLineVisible: false,
      lastValueVisible: false,
    })
    volumen$.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } })

    chart.current = creado
    serieVelas.current = velas$
    serieVolumen.current = volumen$

    // El dibujante va dentro de la serie de velas: así se mueve solo con el zoom y el paneo.
    const primitiva = new DibujosPrimitive()
    primitiva.setColor(colorDeDibujo(temaActual.current))
    velas$.attachPrimitive(primitiva)
    primitivaDibujos.current = primitiva

    // Sonda solo para desarrollo: permite leer y ajustar el gráfico desde la consola.
    if (import.meta.env.DEV) {
      const sonda = window as unknown as {
        __grafico?: IChartApi
        __velas?: ISeriesApi<'Candlestick'>
        __volumen?: ISeriesApi<'Histogram'>
        __dibujos?: DibujosPrimitive
      }
      sonda.__grafico = creado
      sonda.__velas = velas$
      sonda.__volumen = volumen$
      sonda.__dibujos = primitiva
    }

    return () => {
      velas$.detachPrimitive(primitiva)
      creado.remove()
      chart.current = null
      serieVelas.current = null
      serieVolumen.current = null
      primitivaDibujos.current = null
    }
  }, [])

  // 2) Histórico: solo al cambiar de temporalidad o de símbolo. Aquí sí se encuadra.
  useEffect(() => {
    const velas$ = serieVelas.current
    const volumen$ = serieVolumen.current
    const grafico = chart.current
    if (!velas$ || !volumen$ || !grafico) return

    // Las pausas del mercado van siempre: son huecos reales del dato, no un adorno.
    // `indices` dice en qué posición quedó cada vela: los huecos desplazan las posiciones y los
    // dibujos se colocan por posición, así que sin esto quedaban corridos hacia la izquierda.
    const { datos, indices } = conPausas(velas, segundosDe(temporalidad))

    velasActuales.current = velas
    indicesSerie.current = indices
    velas$.setData(datos as CandlestickData<UTCTimestamp>[])
    pintarVolumen(PALETAS[temaActual.current])
    ultimaPintada.current = velas.length ? velas[velas.length - 1].time : null
    // Al cambiar de temporalidad o símbolo: vista legible pegada al presente (no todo de golpe,
    // que era lo que lo ponía lento) y escala de precios automática otra vez.
    escalaManual.current = false
    grafico.priceScale('right').applyOptions({ autoScale: true })
    grafico.timeScale().scrollToRealTime()
  }, [encuadre, pintarVolumen, velas, temporalidad])

  // 3) La vela en vivo: update() NO mueve la vista. El gráfico se queda donde lo dejaste.
  useEffect(() => {
    const velas$ = serieVelas.current
    if (!velas$ || !viva) return
    velas$.update({
      time: viva.time as UTCTimestamp,
      open: viva.open,
      high: viva.high,
      low: viva.low,
      close: viva.close,
    })
    ultimaPintada.current = viva.time
  }, [viva])

  // 4) Tema claro / oscuro sin recrear el gráfico.
  useEffect(() => {
    const grafico = chart.current
    const velas$ = serieVelas.current
    if (!grafico || !velas$) return
    if (temaActual.current === tema) return
    temaActual.current = tema
    const paleta = PALETAS[tema]

    grafico.applyOptions({
      layout: { background: { type: ColorType.Solid, color: paleta.fondo }, textColor: paleta.texto },
      grid: { vertLines: { visible: false }, horzLines: { visible: false } },
      crosshair: {
        vertLine: { color: paleta.cruce, labelBackgroundColor: paleta.etiqueta },
        horzLine: { color: paleta.cruce, labelBackgroundColor: paleta.etiqueta },
      },
      rightPriceScale: { borderColor: paleta.borde },
      timeScale: { borderColor: paleta.borde },
    })
    velas$.applyOptions({
      upColor: paleta.sube,
      downColor: paleta.baja,
      borderUpColor: paleta.sube,
      borderDownColor: paleta.baja,
      wickUpColor: paleta.sube,
      wickDownColor: paleta.baja,
      priceLineColor: paleta.precio,
    })
    pintarVolumen(paleta)
    // Los dibujos cambian con el tema: blancos en el gráfico negro, negros en el blanco.
    primitivaDibujos.current?.setColor(colorDeDibujo(tema))
  }, [tema, pintarVolumen])

  // 5) Mover la escala con el mouse, como en TradingView.
  //    Con autoScale encendida el arrastre VERTICAL no queda: la escala se reencuadra sola y por eso
  //    "no deja subir ni bajar". Se apaga en cuanto el gesto es claramente vertical, y vuelve con
  //    doble clic sobre la escala (o al cambiar de temporalidad, que ya la reengancha arriba).
  useEffect(() => {
    const nodo = contenedor.current
    const grafico = chart.current
    if (!nodo || !grafico) return

    const apagarAutomatica = () => {
      if (escalaManual.current) return
      escalaManual.current = true
      grafico.priceScale('right').applyOptions({ autoScale: false })
    }

    const alPresionar = (evento: MouseEvent) => {
      arrastre.current = { x: evento.clientX, y: evento.clientY }
    }
    const alMover = (evento: MouseEvent) => {
      const inicio = arrastre.current
      if (!inicio || !(evento.buttons & 1)) return
      const horizontal = Math.abs(evento.clientX - inicio.x)
      const vertical = Math.abs(evento.clientY - inicio.y)
      // Un gesto más vertical que horizontal es el que quiere mover la escala de precios.
      if (vertical > 4 && vertical > horizontal * 1.15) apagarAutomatica()
    }
    const alSoltar = () => {
      arrastre.current = null
    }
    const alDobleClic = () => {
      // Doble clic = volver a la escala automática (el "Auto" de TradingView).
      escalaManual.current = false
      grafico.priceScale('right').applyOptions({ autoScale: true })
    }

    nodo.addEventListener('mousedown', alPresionar)
    window.addEventListener('mousemove', alMover)
    window.addEventListener('mouseup', alSoltar)
    nodo.addEventListener('dblclick', alDobleClic)
    return () => {
      nodo.removeEventListener('mousedown', alPresionar)
      window.removeEventListener('mousemove', alMover)
      window.removeEventListener('mouseup', alSoltar)
      nodo.removeEventListener('dblclick', alDobleClic)
    }
  }, [])

  // 6) Los dibujos: se le pasan a la primitiva cada vez que cambian.
  useEffect(() => {
    tiempos.current = velas.map((vela) => vela.time)
    refrescarDibujos()
  }, [dibujos, seleccionado, velas, refrescarDibujos])

  // 7) Con una herramienta elegida, el arrastre deja de mover el gráfico y pasa a dibujar.
  useEffect(() => {
    const grafico = chart.current
    if (!grafico) return
    const dibujando = herramienta !== 'ninguna'
    grafico.applyOptions({
      handleScroll: { pressedMouseMove: !dibujando, horzTouchDrag: !dibujando, vertTouchDrag: !dibujando },
      // El cruce se deja ver: ayuda a apuntar con el clic suelto.
      crosshair: { mode: CrosshairMode.Normal },
    })
  }, [herramienta])

  // 8) Trazar, medir y elegir dibujos con el mouse.
  useEffect(() => {
    const nodo = contenedor.current
    if (!nodo) return

    const distanciaASegmento = (p: Punto, a: Punto, b: Punto) => {
      const dx = b.x - a.x
      const dy = b.y - a.y
      const largo = dx * dx + dy * dy
      if (!largo) return Math.hypot(p.x - a.x, p.y - a.y)
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / largo))
      return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
    }

    const puntoDe = (evento: MouseEvent): Punto => {
      const caja = nodo.getBoundingClientRect()
      return { x: evento.clientX - caja.left, y: evento.clientY - caja.top }
    }

    const anclaDe = (evento: MouseEvent): Ancla | null => {
      const punto = puntoDe(evento)
      return primitivaDibujos.current?.aAncla(punto.x, punto.y) ?? null
    }

    /** Qué dibujo está debajo del mouse (para seleccionarlo). */
    const golpear = (punto: Punto): string | null => {
      const primitiva = primitivaDibujos.current
      if (!primitiva) return null
      let mejor: { id: string; distancia: number } | null = null

      for (const dibujo of dibujosRef.current) {
        const puntos = dibujo.puntos.map((ancla) => primitiva.aPunto(ancla))
        if (puntos.some((candidato) => candidato === null)) continue
        const [a, b] = puntos as Punto[]
        let distancia = Number.POSITIVE_INFINITY

        switch (dibujo.tipo) {
          case 'horizontal':
            distancia = Math.abs(punto.y - a.y)
            break
          case 'vertical':
            distancia = Math.abs(punto.x - a.x)
            break
          case 'tendencia':
          case 'flecha':
            distancia = distanciaASegmento(punto, a, b)
            break
          case 'fibonacci': {
            // Cerca de alguna de las líneas del retroceso, y dentro del tramo que ocupan.
            // El precio de cada nivel sale de la misma función que usa el dibujo.
            const desdeX = Math.min(a.x, b.x)
            const hastaX = Math.max(a.x, b.x)
            const dentroDelTramo = punto.x >= desdeX - 12 && punto.x <= hastaX + 12
            distancia = dentroDelTramo
              ? Math.min(
                  ...NIVELES_FIB.map((nivel) => {
                    const lineaNivel = primitiva.aPunto({
                      tiempo: dibujo.puntos[0].tiempo,
                      precio: precioDeNivelFibonacci(dibujo.puntos, nivel),
                    })
                    return lineaNivel ? Math.abs(punto.y - lineaNivel.y) : Number.POSITIVE_INFINITY
                  }),
                )
              : Number.POSITIVE_INFINITY
            break
          }
          case 'rectangulo':
          case 'posicion': {
            const dentro =
              punto.x >= Math.min(a.x, b.x) - 3 &&
              punto.x <= Math.max(a.x, b.x) + 3 &&
              punto.y >= Math.min(a.y, b.y) - 3 &&
              punto.y <= Math.max(a.y, b.y) + 3
            distancia = dentro
              ? 0
              : Math.min(
                  distanciaASegmento(punto, a, { x: b.x, y: a.y }),
                  distanciaASegmento(punto, { x: b.x, y: a.y }, b),
                  distanciaASegmento(punto, b, { x: a.x, y: b.y }),
                  distanciaASegmento(punto, { x: a.x, y: b.y }, a),
                )
            break
          }
          case 'texto':
            distancia = Math.hypot(punto.x - a.x - 30, punto.y - a.y)
            break
        }

        if (distancia < 10 && (!mejor || distancia < mejor.distancia)) mejor = { id: dibujo.id, distancia }
      }

      return mejor ? mejor.id : null
    }

    /** Busca un tirador cerca del punto en CUALQUIER dibujo: no hace falta seleccionarlo antes. */
    const tiradorCerca = (punto: Punto): { id: string; indice: number } | null => {
      const primitiva = primitivaDibujos.current
      if (!primitiva) return null
      const { ancho, alto } = primitiva.medidas()
      // El elegido va primero, para que sus tiradores ganen si hay solape.
      const orden = [...dibujosRef.current].sort((a, b) => {
        if (a.id === seleccionadoRef.current) return -1
        if (b.id === seleccionadoRef.current) return 1
        return 0
      })
      for (const dibujo of orden) {
        const enPantalla = dibujo.puntos.map((ancla) => primitiva.aPunto(ancla))
        if (enPantalla.some((candidato) => candidato === null)) continue
        const tiradores = manejadores(dibujo, enPantalla as Punto[], ancho, alto)
        const indice = tiradores.findIndex((tirador) => Math.hypot(tirador.x - punto.x, tirador.y - punto.y) <= 10)
        if (indice >= 0) return { id: dibujo.id, indice }
      }
      return null
    }

    const alPresionar = (evento: MouseEvent) => {
      if (evento.button !== 0) return
      const herramienta = herramientaRef.current

      if (herramienta === 'ninguna') {
        // Con solo pasar por encima de un extremo ya se puede agarrar: no hace falta elegir antes.
        const punto = puntoDe(evento)
        const cerca = tiradorCerca(punto)
        if (cerca) {
          estirando.current = cerca
          onSeleccionarRef.current(cerca.id)
          // Se corta el clic aquí: así la librería no se entera y el gráfico NO se arrastra.
          evento.stopPropagation()
          evento.preventDefault()
          return
        }
        // Si no es un tirador, empieza el arrastre normal del gráfico: manita cerrada.
        nodo.style.cursor = 'grabbing'
        onSeleccionarRef.current(golpear(punto))
        return
      }

      const ancla = anclaDe(evento)
      if (!ancla) return
      evento.preventDefault()

      if (herramienta === 'medir') {
        primerAncla.current = ancla
        primitivaDibujos.current?.setMedicion({
          desde: ancla,
          hasta: ancla,
          segundosPorVela: segundosPorVela(tiempos.current),
        })
        return
      }

      if (UNA_PUNTA.includes(herramienta)) {
        const texto = herramienta === 'texto' ? (window.prompt('Nota') ?? '').trim() : undefined
        if (herramienta === 'texto' && !texto) return
        onCrearRef.current({
          id: nuevoId(),
          tipo: herramienta as Dibujo['tipo'],
          puntos: [ancla],
          color: colorDeDibujo(temaActual.current),
          texto,
        })
        return
      }

      // Figuras de dos puntos: el primer clic fija el inicio y el segundo la cierra. Entre los dos,
      // la figura sigue al mouse sin tener que apretar nada, como en TradingView.
      if (!primerAncla.current) {
        primerAncla.current = ancla
        borrador.current = {
          id: 'borrador',
          tipo: herramienta as Dibujo['tipo'],
          puntos: [ancla, ancla],
          color: colorDeDibujo(temaActual.current),
        }
        refrescarDibujos()
        return
      }

      const inicio = primerAncla.current
      primerAncla.current = null
      borrador.current = null
      onCrearRef.current({
        id: nuevoId(),
        tipo: herramienta as Dibujo['tipo'],
        puntos: [inicio, ancla],
        color: colorDeDibujo(temaActual.current),
      })
      refrescarDibujos()
    }

    const alMover = (evento: MouseEvent) => {
      // Al pasar por encima de un extremo: se muestran sus tiradores y la mano cambia a "agarrar".
      // Si se está apretando (arrastrando el gráfico) NO se toca el cursor: la manita se mantiene
      // hasta que se suelta, que es lo que se espera.
      if (!estirando.current && !(evento.buttons & 1)) {
        const cerca = tiradorCerca(puntoDe(evento))
        nodo.style.cursor = cerca ? 'grab' : ''
        if (cerca) {
          primitivaDibujos.current?.setDatos(
            dibujosRef.current,
            cerca.id,
            tiempos.current,
            indicesSerie.current,
          )
        } else if (!seleccionadoRef.current) {
          primitivaDibujos.current?.setDatos(dibujosRef.current, null, tiempos.current, indicesSerie.current)
        }
      }

      // Estirando un tirador: se mueve solo ese extremo y se guarda al soltar.
      const enCurso = estirando.current
      if (enCurso) {
        const primitiva = primitivaDibujos.current
        const punto = puntoDe(evento)
        const ancla = primitiva?.aAncla(punto.x, punto.y)
        const dibujo = dibujosRef.current.find((candidato) => candidato.id === enCurso.id)
        if (ancla && dibujo) {
          let puntos: Ancla[]
          if (dibujo.tipo === 'horizontal') {
            puntos = [{ tiempo: dibujo.puntos[0].tiempo, precio: ancla.precio }]
          } else if (dibujo.tipo === 'vertical') {
            puntos = [{ tiempo: ancla.tiempo, precio: dibujo.puntos[0].precio }]
          } else {
            puntos = [...dibujo.puntos]
            puntos[enCurso.indice] = ancla
          }
          onEditarRef.current?.({ ...dibujo, puntos })
        }
        return
      }

      if (!primerAncla.current) return
      const ancla = anclaDe(evento)
      if (!ancla) return

      // La regla de medir se arrastra (como en TradingView); las figuras siguen al mouse solas.
      if (herramientaRef.current === 'medir') {
        if (!(evento.buttons & 1)) return
        primitivaDibujos.current?.setMedicion({
          desde: primerAncla.current,
          hasta: ancla,
          segundosPorVela: segundosPorVela(tiempos.current),
        })
        return
      }

      if (borrador.current) {
        borrador.current = { ...borrador.current, puntos: [primerAncla.current, ancla] }
        refrescarDibujos()
      }
    }

    const alSoltar = () => {
      estirando.current = null
      nodo.style.cursor = ''
      // Solo la regla de medir termina al soltar; las figuras se cierran con el segundo clic.
      if (herramientaRef.current !== 'medir') return
      primerAncla.current = null
      primitivaDibujos.current?.setMedicion(null)
    }

    const alTeclear = (evento: KeyboardEvent) => {
      if (evento.key !== 'Escape') return
      primerAncla.current = null
      borrador.current = null
      primitivaDibujos.current?.setMedicion(null)
      refrescarDibujos()
    }

    /** Clic derecho: cancela lo que se esté trazando, y si no hay nada, deja el modo de dibujo. */
    const alMenu = (evento: MouseEvent) => {
      evento.preventDefault()
      const trazando = Boolean(primerAncla.current || borrador.current)
      primerAncla.current = null
      borrador.current = null
      primitivaDibujos.current?.setMedicion(null)
      refrescarDibujos()
      if (!trazando) onSalirModoRef.current?.()
    }

    nodo.addEventListener('mousedown', alPresionar, true)
    window.addEventListener('mousemove', alMover)
    window.addEventListener('mouseup', alSoltar)
    window.addEventListener('keydown', alTeclear)
    nodo.addEventListener('contextmenu', alMenu)
    return () => {
      nodo.removeEventListener('mousedown', alPresionar, true)
      window.removeEventListener('mousemove', alMover)
      window.removeEventListener('mouseup', alSoltar)
      window.removeEventListener('keydown', alTeclear)
      nodo.removeEventListener('contextmenu', alMenu)
    }
  }, [refrescarDibujos])

  return <div className="grafico" ref={contenedor} />
}
