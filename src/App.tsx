// Gráfico de trading: velas de tu MetaTrader 5, temporalidades, tema y pausas del mercado.

import { useEffect, useMemo, useState } from 'react'
import { Grafico, type Tema } from './components/Grafico'
import {
  TEMPORALIDADES,
  cargarResumen,
  cargarVelas,
  duracionLarga,
  formatearPrecio,
  horaServidor,
  leerLatido,
  limpiarSimbolo,
  nombreVisible,
  resumenPausas,
  type Latido,
  type ResumenExport,
  type Temporalidad,
  type Vela,
} from './lib/velas'

const INTERVALO_VIVO = 2000
const CLAVE_TEMA = 'grafico-tema'
const CLAVE_PAUSAS = 'grafico-pausas'

export default function App() {
  const [resumen, setResumen] = useState<ResumenExport | null>(null)
  const [simbolo, setSimbolo] = useState('')
  const [temporalidad, setTemporalidad] = useState<Temporalidad>('15m')
  const [velas, setVelas] = useState<Vela[]>([])
  const [viva, setViva] = useState<Vela | null>(null)
  const [latido, setLatido] = useState<Latido | null>(null)
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState('')
  const [enVivo, setEnVivo] = useState(true)
  const [tema, setTema] = useState<Tema>(() => (localStorage.getItem(CLAVE_TEMA) === 'claro' ? 'claro' : 'oscuro'))
  const [pausas, setPausas] = useState(() => localStorage.getItem(CLAVE_PAUSAS) !== 'no')

  useEffect(() => {
    localStorage.setItem(CLAVE_TEMA, tema)
  }, [tema])

  useEffect(() => {
    localStorage.setItem(CLAVE_PAUSAS, pausas ? 'si' : 'no')
  }, [pausas])

  // 1) Qué símbolo exportó el script.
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

  // 2) Histórico de la temporalidad elegida. Una carga vieja no puede pisar a la nueva.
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

  // 3) La vela en vivo se guarda aparte: el gráfico la pega con update() y NO mueve la vista.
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
      if (ultima) setViva(ultima)
    }

    void tick()
    const temporizador = window.setInterval(tick, INTERVALO_VIVO)
    return () => {
      activo = false
      window.clearInterval(temporizador)
    }
  }, [enVivo, temporalidad])

  const precio = useMemo(() => {
    const referencia = viva ?? velas[velas.length - 1]
    const anterior = velas[velas.length - 2] ?? velas[velas.length - 1]
    if (!referencia) return null
    const cambio = anterior ? referencia.close - anterior.close : 0
    const porcentaje = anterior?.close ? (cambio / anterior.close) * 100 : 0
    return { valor: referencia.close, cambio, porcentaje, sube: cambio >= 0 }
  }, [velas, viva])

  const titulo = nombreVisible(simbolo)
  const vivoAhora = Boolean(latido?.ultimas?.[temporalidad])
  // Pausas medidas de los propios datos: cada hueco es un cierre del mercado.
  const medidas = useMemo(() => resumenPausas(velas, temporalidad), [velas, temporalidad])

  return (
    <div className="app" data-tema={tema}>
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

          <button
            type="button"
            className={pausas ? 'tf is-activa' : 'tf'}
            title="Marcar los huecos en que el mercado estuvo cerrado"
            onClick={() => setPausas((valor) => !valor)}
          >
            pausas
          </button>

          <button
            type="button"
            className="tf tf-icono"
            title={tema === 'oscuro' ? 'Pasar a modo claro' : 'Pasar a modo oscuro'}
            aria-label={tema === 'oscuro' ? 'Pasar a modo claro' : 'Pasar a modo oscuro'}
            onClick={() => setTema((valor) => (valor === 'oscuro' ? 'claro' : 'oscuro'))}
          >
            {tema === 'oscuro' ? '☀' : '☾'}
          </button>
        </div>
      </header>

      <main className="lienzo">
        {cargando && <p className="aviso">Cargando velas…</p>}
        {!cargando && error && !velas.length && <p className="aviso is-error">{error}</p>}
        {!cargando && velas.length > 0 && (
          <Grafico
            velas={velas}
            viva={viva}
            tema={tema}
            temporalidad={temporalidad}
            pausas={pausas}
            encuadre={`${simbolo}-${temporalidad}`}
          />
        )}
      </main>

      <footer className="pie">
        <span>
          {velas.length.toLocaleString('es-CO')} velas de {temporalidad}
          {latido ? ` · última lectura ${new Date(latido.generado).toLocaleTimeString('es-CO')}` : ' · sin lectura en vivo'}
          {medidas.huecos > 0 && (
            <>
              {' · '}
              <strong>{medidas.huecos}</strong> pausas del mercado: la típica {duracionLarga(medidas.tipica)}, la mayor{' '}
              {duracionLarga(medidas.mayor)}
              {medidas.ejemplo && (
                <>
                  {' '}
                  ({horaServidor(medidas.ejemplo.cierra)} → {horaServidor(medidas.ejemplo.abre)})
                </>
              )}
              {' · hora del servidor'}
            </>
          )}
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
