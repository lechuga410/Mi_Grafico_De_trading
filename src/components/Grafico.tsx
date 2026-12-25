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

export type Tema = 'oscuro' | 'claro'

interface GraficoProps {
  velas: Vela[]
  /** Vela que se está formando: se pega con update(), sin mover la vista. */
  viva?: Vela | null
  tema: Tema
  temporalidad: Temporalidad
  /** Cambia cuando hay que reencuadrar (símbolo o temporalidad nuevos). */
  encuadre: string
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
 */
export function conPausas(velas: Vela[], temporalidad: Temporalidad): (CandlestickData<UTCTimestamp> | WhitespaceData<UTCTimestamp>)[] {
  const paso = segundosDe(temporalidad)
  const salida: (CandlestickData<UTCTimestamp> | WhitespaceData<UTCTimestamp>)[] = []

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
            salida.push({ time: redondeado as UTCTimestamp })
          }
        }
      }
    }
    salida.push({
      time: vela.time as UTCTimestamp,
      open: vela.open,
      high: vela.high,
      low: vela.low,
      close: vela.close,
    })
  })

  return salida
}

export function Grafico({ velas, viva, tema, temporalidad, encuadre }: GraficoProps) {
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

    // Sonda solo para desarrollo: permite leer y ajustar el gráfico desde la consola.
    if (import.meta.env.DEV) {
      const sonda = window as unknown as {
        __grafico?: IChartApi
        __velas?: ISeriesApi<'Candlestick'>
        __volumen?: ISeriesApi<'Histogram'>
      }
      sonda.__grafico = creado
      sonda.__velas = velas$
      sonda.__volumen = volumen$
    }

    return () => {
      creado.remove()
      chart.current = null
      serieVelas.current = null
      serieVolumen.current = null
    }
  }, [])

  // 2) Histórico: solo al cambiar de temporalidad o de símbolo. Aquí sí se encuadra.
  useEffect(() => {
    const velas$ = serieVelas.current
    const volumen$ = serieVolumen.current
    const grafico = chart.current
    if (!velas$ || !volumen$ || !grafico) return

    // Las pausas del mercado van siempre: son huecos reales del dato, no un adorno.
    const datos = conPausas(velas, temporalidad)

    velasActuales.current = velas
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

  return <div className="grafico" ref={contenedor} />
}
