// Gráfico de trading: velas de tu MetaTrader 5, temporalidades y seguimiento en vivo.

import { useEffect, useMemo, useState } from 'react'
import { Grafico } from './components/Grafico'
import {
  TEMPORALIDADES,
  aplicarVela,
  cargarResumen,
  cargarVelas,
  formatearPrecio,
  leerLatido,
  limpiarSimbolo,
  nombreVisible,
  type Latido,
  type ResumenExport,
  type Temporalidad,
  type Vela,
} from './lib/velas'

const INTERVALO_VIVO = 2000

export default function App() {
  const [resumen, setResumen] = useState<ResumenExport | null>(null)
  const [simbolo, setSimbolo] = useState('')
  const [temporalidad, setTemporalidad] = useState<Temporalidad>('15m')
  const [velas, setVelas] = useState<Vela[]>([])
  const [latido, setLatido] = useState<Latido | null>(null)
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState('')
  const [enVivo, setEnVivo] = useState(true)

  // 1) Saber qué símbolo exportó el script.
  useEffect(() => {
    let vivo = true
    cargarResumen().then((datos) => {
      if (!vivo) return
      setResumen(datos)
      setSimbolo(datos?.symbol ?? 'XAUUSD')
      if (!datos) setCargando(false)
    })
    return () => {
      vivo = false
    }
  }, [])

  // 2) Cargar el histórico de la temporalidad elegida. Una carga vieja no puede pisar a la nueva.
  useEffect(() => {
    if (!simbolo) return
    let vigente = true
    setCargando(true)
    setError('')

    cargarVelas(limpiarSimbolo(simbolo), temporalidad).then((datos) => {
      if (!vigente) return
      if (!datos || !datos.length) {
        setVelas([])
        setError(`No hay velas de ${temporalidad} exportadas. Corre en tu PC:  python scripts/exportar-velas.py`)
      } else {
        setVelas(datos)
        setError('')
      }
      setCargando(false)
    })

    return () => {
      vigente = false
    }
  }, [simbolo, temporalidad])

  // 3) Seguimiento en vivo: el script deja la última vela en /data/vivo.json y aquí se pega.
  useEffect(() => {
    if (!enVivo) return
    let activo = true

    const tick = async () => {
      const dato = await leerLatido()
      if (!activo) return
      if (!dato) {
        setLatido(null)
        return
      }
      setLatido(dato)
      const ultima = dato.ultimas?.[temporalidad]
      if (ultima) {
        setVelas((actuales) => (actuales.length ? aplicarVela(actuales, ultima) : actuales))
      }
    }

    void tick()
    const temporizador = window.setInterval(tick, INTERVALO_VIVO)
    return () => {
      activo = false
      window.clearInterval(temporizador)
    }
  }, [enVivo, temporalidad])

  const precio = useMemo(() => {
    const ultima = velas[velas.length - 1]
    if (!ultima) return null
    const anterior = velas[velas.length - 2]
    const cambio = anterior ? ultima.close - anterior.close : 0
    const porcentaje = anterior && anterior.close ? (cambio / anterior.close) * 100 : 0
    return { valor: ultima.close, cambio, porcentaje, sube: cambio >= 0 }
  }, [velas])

  const titulo = nombreVisible(simbolo)
  const vivoAhora = Boolean(latido?.ultimas?.[temporalidad])

  return (
    <div className="app">
      <header className="barra">
        <div className="barra-marca">
          <span className="punto" data-vivo={vivoAhora} />
          <strong>{titulo}</strong>
          <span className="barra-mercado">{resumen?.broker ?? 'MetaTrader 5'}</span>
        </div>

        <div className="barra-precio">
          <span className={`precio ${precio?.sube ? 'is-sube' : 'is-baja'}`}>{formatearPrecio(precio?.valor)}</span>
          {precio && (
            <span className={`cambio ${precio.sube ? 'is-sube' : 'is-baja'}`}>
              {precio.sube ? '▲' : '▼'} {formatearPrecio(Math.abs(precio.cambio))} ({precio.porcentaje.toFixed(2)}%)
            </span>
          )}
          {latido?.bid && latido?.ask && (
            <span className="barra-spread">
              bid {formatearPrecio(latido.bid)} · ask {formatearPrecio(latido.ask)}
              {latido.spread ? ` · spread ${latido.spread}` : ''}
            </span>
          )}
        </div>

        <div className="barra-temporalidades">
          {TEMPORALIDADES.map((tf) => (
            <button
              key={tf.id}
              type="button"
              className={tf.id === temporalidad ? 'tf is-activa' : 'tf'}
              onClick={() => setTemporalidad(tf.id)}
            >
              {tf.etiqueta}
            </button>
          ))}
          <button type="button" className={enVivo ? 'tf is-vivo' : 'tf'} onClick={() => setEnVivo((valor) => !valor)}>
            {enVivo ? 'en vivo' : 'pausado'}
          </button>
        </div>
      </header>

      <main className="lienzo">
        {cargando && <p className="aviso">Cargando velas…</p>}
        {!cargando && error && !velas.length && <p className="aviso is-error">{error}</p>}
        {!cargando && velas.length > 0 && (
          <Grafico velas={velas} simbolo={simbolo} marca={temporalidad === 'D' || temporalidad === 'S' || temporalidad === 'M' ? '' : temporalidad} />
        )}
      </main>

      <footer className="pie">
        <span>
          {velas.length.toLocaleString('es-CO')} velas de {temporalidad}
          {latido ? ` · última lectura ${new Date(latido.generado).toLocaleTimeString('es-CO')}` : ' · sin lectura en vivo'}
        </span>
        <span>
          Datos de tu MetaTrader 5 · Gráfico con Lightweight Charts de{' '}
          <a href="https://www.tradingview.com/" target="_blank" rel="noreferrer">
            TradingView
          </a>
        </span>
      </footer>
    </div>
  )
}
