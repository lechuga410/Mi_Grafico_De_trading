// El gráfico: velas sobre Lightweight Charts v5 (el motor del propio TradingView).
// Renderiza en canvas: crosshair, zoom, paneo y escalas vienen de la librería.

import { useEffect, useRef } from 'react'
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  createChart,
  createTextWatermark,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from 'lightweight-charts'
import { nombreVisible, type Vela } from '../lib/velas'

interface GraficoProps {
  velas: Vela[]
  simbolo: string
  /** Texto pequeño en el centro del gráfico. */
  marca: string
}

const COLOR_SUBE = '#26a69a'
const COLOR_BAJA = '#ef5350'

export function Grafico({ velas, simbolo, marca }: GraficoProps) {
  const contenedor = useRef<HTMLDivElement | null>(null)
  const chart = useRef<IChartApi | null>(null)
  const serieVelas = useRef<ISeriesApi<'Candlestick'> | null>(null)
  const serieVolumen = useRef<ISeriesApi<'Histogram'> | null>(null)
  const marcaAgua = useRef<{ applyOptions: (opciones: unknown) => void } | null>(null)

  // Crear el gráfico una sola vez.
  useEffect(() => {
    const nodo = contenedor.current
    if (!nodo) return

    const creado = createChart(nodo, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: '#0b1017' },
        textColor: '#c9d4e3',
        fontFamily: 'Inter, Segoe UI, sans-serif',
        attributionLogo: true,
        panes: { separatorColor: '#1e2836', separatorHoverColor: '#2c3a4d', enableResize: false },
      },
      grid: {
        vertLines: { color: 'rgba(120, 140, 170, 0.08)' },
        horzLines: { color: 'rgba(120, 140, 170, 0.08)' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: 'rgba(180, 200, 225, 0.45)', width: 1, style: 2, labelBackgroundColor: '#2a3646' },
        horzLine: { color: 'rgba(180, 200, 225, 0.45)', width: 1, style: 2, labelBackgroundColor: '#2a3646' },
      },
      rightPriceScale: {
        borderColor: '#1e2836',
        scaleMargins: { top: 0.08, bottom: 0.26 },
      },
      timeScale: {
        borderColor: '#1e2836',
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 6,
        barSpacing: 7,
      },
      localization: {
        locale: 'es-CO',
        priceFormatter: (precio: number) => precio.toFixed(2),
      },
    })

    const serieCandles = creado.addSeries(CandlestickSeries, {
      upColor: COLOR_SUBE,
      downColor: COLOR_BAJA,
      borderUpColor: COLOR_SUBE,
      borderDownColor: COLOR_BAJA,
      wickUpColor: COLOR_SUBE,
      wickDownColor: COLOR_BAJA,
      priceLineWidth: 1,
      priceLineColor: 'rgba(180, 200, 225, 0.5)',
    })

    const volumen = creado.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: '',
      priceLineVisible: false,
      lastValueVisible: false,
    })
    volumen.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } })

    chart.current = creado
    serieVelas.current = serieCandles
    serieVolumen.current = volumen

    const pane = creado.panes()[0]
    if (pane) {
      marcaAgua.current = createTextWatermark(pane, {
        horzAlign: 'center',
        vertAlign: 'center',
        lines: [{ text: nombreVisible(simbolo), color: 'rgba(140, 165, 200, 0.09)', fontSize: 74 }],
      }) as unknown as { applyOptions: (opciones: unknown) => void }
    }

    return () => {
      creado.remove()
      chart.current = null
      serieVelas.current = null
      serieVolumen.current = null
      marcaAgua.current = null
    }
  }, [])

  // Cambiar de símbolo o de temporalidad: reemplaza la serie y encuadra.
  useEffect(() => {
    const grafico = chart.current
    const velas$ = serieVelas.current
    const volumen$ = serieVolumen.current
    if (!grafico || !velas$ || !volumen$) return

    velas$.setData(
      velas.map((vela) => ({
        time: vela.time as UTCTimestamp,
        open: vela.open,
        high: vela.high,
        low: vela.low,
        close: vela.close,
      })),
    )
    volumen$.setData(
      velas.map((vela) => ({
        time: vela.time as UTCTimestamp,
        value: vela.volume ?? 0,
        color: vela.close >= vela.open ? 'rgba(38, 166, 154, 0.35)' : 'rgba(239, 83, 80, 0.35)',
      })),
    )
    grafico.timeScale().scrollToRealTime()
  }, [velas])

  // La marca de agua sigue al símbolo.
  useEffect(() => {
    marcaAgua.current?.applyOptions({
      horzAlign: 'center',
      vertAlign: 'center',
      lines: [{ text: `${nombreVisible(simbolo)}${marca ? ` · ${marca}` : ''}`, color: 'rgba(140, 165, 200, 0.09)', fontSize: 74 }],
    })
  }, [simbolo, marca])

  return <div className="grafico" ref={contenedor} />
}
