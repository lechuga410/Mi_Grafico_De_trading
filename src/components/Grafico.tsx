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
  type UTCTimestamp,
  type WhitespaceData,
} from 'lightweight-charts'
import { segundosDe, type Temporalidad, type Vela } from '../lib/velas'
import { UNA_PUNTA, nuevoId, type Ancla, type Dibujo, type Herramienta } from '../lib/dibujos'
import { DibujosPrimitive, segundosPorVela, type Punto } from './dibujosPrimitive'

export type Tema = 'oscuro' | 'claro'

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
  color: string
  seleccionado: string | null
  onCrear: (dibujo: Dibujo) => void
  onSeleccionar: (id: string | null) => void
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
  color,
  seleccionado,
  onCrear,
  onSeleccionar,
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
  const colorRef = useRef(color)
  const onCrearRef = useRef(onCrear)
  const onSeleccionarRef = useRef(onSeleccionar)

  dibujosRef.current = dibujos
  seleccionadoRef.current = seleccionado
  herramientaRef.current = herramienta
  colorRef.current = color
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
        // Se puede alejar bastante, pero no hasta el punto de dibujar 90.000 velas de golpe:
        // eso es lo que lo volvía lento. Con esto caben ~10.000 a la vista y sigue fluido.
        minBarSpacing: 0.15,
        // Arrastrar y escalar, como en TradingView.
        fixLeftEdge: false,
        fixRightEdge: false,
        lockVisibleTimeRangeOnResize: true,
      },
      handleScroll: {
        // La rueda la manejo yo, animada: la de la librería salta de golpe y se siente tosca.
        mouseWheel: false,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: true,
      },
      handleScale: {
        axisPressedMouseMove: { time: true, price: true },
        axisDoubleClickReset: { time: true, price: true },
        mouseWheel: false,
        pinch: true,
      },
      kineticScroll: { mouse: true, touch: true },
      localization: {
        locale: 'es-CO',
        priceFormatter: (precio: number) => precio.toFixed(2),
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
      crosshair: { mode: dibujando ? CrosshairMode.Hidden : CrosshairMode.Normal },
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

    const alPresionar = (evento: MouseEvent) => {
      if (evento.button !== 0) return
      const herramienta = herramientaRef.current

      if (herramienta === 'ninguna') {
        onSeleccionarRef.current(golpear(puntoDe(evento)))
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
          color: colorRef.current,
          texto,
        })
        return
      }

      primerAncla.current = ancla
      borrador.current = {
        id: 'borrador',
        tipo: herramienta as Dibujo['tipo'],
        puntos: [ancla, ancla],
        color: colorRef.current,
      }
      refrescarDibujos()
    }

    const alMover = (evento: MouseEvent) => {
      if (!primerAncla.current) return
      const ancla = anclaDe(evento)
      if (!ancla) return

      if (herramientaRef.current === 'medir') {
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
      if (herramientaRef.current === 'medir') {
        primerAncla.current = null
        primitivaDibujos.current?.setMedicion(null)
        return
      }
      const enCurso = borrador.current
      if (primerAncla.current && enCurso) {
        borrador.current = null
        primerAncla.current = null
        onCrearRef.current({ ...enCurso, id: nuevoId() })
        refrescarDibujos()
      }
    }

    const alTeclear = (evento: KeyboardEvent) => {
      if (evento.key !== 'Escape') return
      primerAncla.current = null
      borrador.current = null
      primitivaDibujos.current?.setMedicion(null)
      refrescarDibujos()
    }

    nodo.addEventListener('mousedown', alPresionar)
    window.addEventListener('mousemove', alMover)
    window.addEventListener('mouseup', alSoltar)
    window.addEventListener('keydown', alTeclear)
    return () => {
      nodo.removeEventListener('mousedown', alPresionar)
      window.removeEventListener('mousemove', alMover)
      window.removeEventListener('mouseup', alSoltar)
      window.removeEventListener('keydown', alTeclear)
    }
  }, [refrescarDibujos])

  // 9) Zoom con la rueda, animado y anclado en el cursor (como TradingView).
  //    La librería cambia el ancho de vela de golpe: eso es lo que se siente tosco. Aquí se
  //    interpola el ancho en ~170 ms con frenada suave, y el punto de debajo del cursor se queda
  //    quieto, que es lo que hace que el gesto se sienta natural.
  useEffect(() => {
    const nodo = contenedor.current
    const grafico = chart.current
    if (!nodo || !grafico) return

    let animacion = 0
    const ANCHO_MINIMO = 0.15
    const ANCHO_MAXIMO = 80
    const DURACION = 170
    /** A dónde va el zoom acumulando muescas; si el gesto para, se reinicia. */
    let objetivoAcumulado = 0
    let ultimoGesto = 0

    const alRodar = (evento: WheelEvent) => {
      const escala = grafico.timeScale()
      const caja = nodo.getBoundingClientRect()
      const ancho = escala.width()
      if (!ancho) return
      // El ratón de verdad manda deltaY en LÍNEAS (3), no en píxeles (100): si no se convierte,
      // el paso queda en un 2 % y parece que la rueda no hace nada.
      const bruto =
        evento.deltaMode === 1 ? evento.deltaY * 16 : evento.deltaMode === 2 ? evento.deltaY * 400 : evento.deltaY
      // Y aunque el cursor esté sobre la escala de precios (a la derecha), la rueda tiene que hacer algo.
      const x = Math.max(0, Math.min(ancho, evento.clientX - caja.left))
      evento.preventDefault()

      const actual = escala.options().barSpacing ?? 6
      // El gráfico reserva `rightOffset` velas a la derecha y el rango visible las incluye, así que
      // el ancho del rango NO es ancho/barSpacing. Se mide ese desfase para no quedar corto:
      // si no, cada muesca pedía un zoom y el gráfico ponía otro, y la vista vibraba.
      const rangoActual = escala.getVisibleLogicalRange()
      const desfase = rangoActual ? rangoActual.to - rangoActual.from - ancho / actual : 0

      // deltaY positivo = alejar (comprobado a mano); se limita para que un gesto brusco no salte.
      const paso = Math.max(-0.4, Math.min(0.4, bruto / 500))
      // En una ráfaga de rueda cada evento partía del valor a medias y solo contaba el último:
      // 12 muescas daban un paso. Se acumula sobre el objetivo anterior mientras el gesto siga.
      const ahora = performance.now()
      const base = objetivoAcumulado && ahora - ultimoGesto < 300 ? objetivoAcumulado : actual
      ultimoGesto = ahora
      const objetivo = Math.min(ANCHO_MAXIMO, Math.max(ANCHO_MINIMO, base * (1 - paso)))
      objetivoAcumulado = objetivo
      if (Math.abs(objetivo - actual) < 0.0005) return

      // El punto de tiempo que hay debajo del cursor: hay que dejarlo donde está.
      const ancla = escala.coordinateToLogical(x)
      if (ancla === null) return

      cancelAnimationFrame(animacion)
      const arranque = performance.now()
      const desde = actual

      const paso2 = (ahoraFrame: number) => {
        const t = Math.min(1, (ahoraFrame - arranque) / DURACION)
        const suave = 1 - Math.pow(1 - t, 3)
        const barra = desde + (objetivo - desde) * suave
        const izquierda = (ancla as number) - x / barra
        escala.setVisibleLogicalRange({ from: izquierda, to: izquierda + ancho / barra + desfase })
        if (t < 1) animacion = requestAnimationFrame(paso2)
      }
      animacion = requestAnimationFrame(paso2)
    }

    nodo.addEventListener('wheel', alRodar, { passive: false })
    return () => {
      cancelAnimationFrame(animacion)
      nodo.removeEventListener('wheel', alRodar)
    }
  }, [])

  return <div className="grafico" ref={contenedor} />
}
