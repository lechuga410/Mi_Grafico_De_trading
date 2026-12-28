// Gráfico de trading: velas de tu MetaTrader 5, temporalidades, tema y pausas del mercado.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Grafico, type Tema } from './components/Grafico'
import { BarraDibujos } from './components/BarraDibujos'
import { cargarDibujos, guardarDibujos, type Dibujo, type Herramienta } from './lib/dibujos'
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
  segundosDe,
  type Latido,
  type ResumenExport,
  type Temporalidad,
  type Vela,
} from './lib/velas'

const INTERVALO_VIVO = 2000
const CLAVE_TEMA = 'grafico-tema'

/** Cuánto falta para que cierre la vela, en el formato de TradingView (12:34 o 1:02:03). */
function textoRestante(segundos: number): string {
  const total = Math.max(0, Math.round(segundos))
  const horas = Math.floor(total / 3600)
  const minutos = Math.floor((total % 3600) / 60)
  const resto = total % 60
  const dos = (valor: number) => String(valor).padStart(2, '0')
  return horas > 0 ? `${horas}:${dos(minutos)}:${dos(resto)}` : `${dos(minutos)}:${dos(resto)}`
}

export default function App() {
  const [resumen, setResumen] = useState<ResumenExport | null>(null)
  const [simbolo, setSimbolo] = useState('')
  const [temporalidad, setTemporalidad] = useState<Temporalidad>('15m')
  /** Momento local en que llegó el último latido: sirve para contar con la hora del servidor. */
  const marcaLatido = useRef(0)
  const [velas, setVelas] = useState<Vela[]>([])
  const [viva, setViva] = useState<Vela | null>(null)
  const [latido, setLatido] = useState<Latido | null>(null)
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState('')
  const [enVivo, setEnVivo] = useState(true)
  const [tema, setTema] = useState<Tema>(() => (localStorage.getItem(CLAVE_TEMA) === 'claro' ? 'claro' : 'oscuro'))
  // ── Dibujos ─────────────────────────────────────────────
  const [dibujos, setDibujos] = useState<Dibujo[]>([])
  const [herramienta, setHerramienta] = useState<Herramienta>('ninguna')
  const [seleccionado, setSeleccionado] = useState<string | null>(null)

  // Se cargan al saber el símbolo y se guardan solos en cada cambio.
  useEffect(() => {
    if (!simbolo) return
    setDibujos(cargarDibujos(simbolo))
    setSeleccionado(null)
  }, [simbolo])

  useEffect(() => {
    if (!simbolo) return
    guardarDibujos(simbolo, dibujos)
  }, [simbolo, dibujos])

  const crearDibujo = useCallback((dibujo: Dibujo) => setDibujos((previos) => [...previos, dibujo]), [])

  /** Al estirar por los tiradores: se reemplaza la figura por la misma con los extremos nuevos. */
  const editarDibujo = useCallback(
    (cambiado: Dibujo) => setDibujos((previos) => previos.map((dibujo) => (dibujo.id === cambiado.id ? cambiado : dibujo))),
    [],
  )

  const borrarSeleccionado = useCallback(() => {
    setDibujos((previos) => previos.filter((dibujo) => dibujo.id !== seleccionado))
    setSeleccionado(null)
  }, [seleccionado])

  const borrarTodo = useCallback(() => {
    if (!window.confirm('¿Borrar todos los dibujos de este gráfico?')) return
    setDibujos([])
    setSeleccionado(null)
  }, [])

  const deshacer = useCallback(() => setDibujos((previos) => previos.slice(0, -1)), [])

  // La tecla Supr borra el dibujo elegido.
  useEffect(() => {
    const alTeclear = (evento: KeyboardEvent) => {
      if (!seleccionado) return
      if (evento.key !== 'Delete' && evento.key !== 'Backspace') return
      evento.preventDefault()
      borrarSeleccionado()
    }
    window.addEventListener('keydown', alTeclear)
    return () => window.removeEventListener('keydown', alTeclear)
  }, [seleccionado, borrarSeleccionado])

  useEffect(() => {
    localStorage.setItem(CLAVE_TEMA, tema)
  }, [tema])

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
      marcaLatido.current = Date.now()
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

  // Contador de cierre de la vela que se está formando, en la escala de precios como TradingView.
  // Se cuenta con la hora del SERVIDOR (server_now) y lo transcurrido desde que llegó el latido,
  // para que baje segundo a segundo sin dar saltos cada 2 s.
  const [restante, setRestante] = useState<number | null>(null)
  useEffect(() => {
    const calcular = () => {
      const abrio = viva?.time
      const delServidor = latido?.server_now
      if (!abrio || delServidor === undefined || delServidor === null) {
        setRestante(null)
        return
      }
      const ahoraServidor = delServidor + (Date.now() - marcaLatido.current) / 1000
      setRestante(Math.max(0, abrio + segundosDe(temporalidad) - ahoraServidor))
    }
    calcular()
    const temporizador = window.setInterval(calcular, 1000)
    return () => window.clearInterval(temporizador)
  }, [viva, latido, temporalidad])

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

        <BarraDibujos
          herramienta={herramienta}
          onHerramienta={setHerramienta}
          cuantos={dibujos.length}
          haySeleccion={Boolean(seleccionado)}
          onBorrarSeleccion={borrarSeleccionado}
          onBorrarTodo={borrarTodo}
          onDeshacer={deshacer}
        />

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
            encuadre={`${simbolo}-${temporalidad}`}
            dibujos={dibujos}
            herramienta={herramienta}
            seleccionado={seleccionado}
            onCrear={crearDibujo}
            onSeleccionar={setSeleccionado}
            onSalirModo={() => setHerramienta('ninguna')}
            onEditar={editarDibujo}
          />
        )}
        {restante !== null && (
          <span className="cierre" title="Tiempo que falta para que cierre la vela">
            {textoRestante(restante)}
          </span>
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
