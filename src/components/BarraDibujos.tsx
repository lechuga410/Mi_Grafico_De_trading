// La barra de dibujo: elegir herramienta, color y borrar.

import { COLORES, ETIQUETAS, type Herramienta } from '../lib/dibujos'

interface BarraDibujosProps {
  herramienta: Herramienta
  onHerramienta: (herramienta: Herramienta) => void
  color: string
  onColor: (color: string) => void
  cuantos: number
  haySeleccion: boolean
  onBorrarSeleccion: () => void
  onBorrarTodo: () => void
  onDeshacer: () => void
}

/** Símbolo rápido para cada herramienta (sin depender de ninguna librería de iconos). */
const SIMBOLOS: Record<Herramienta, string> = {
  ninguna: '↖',
  tendencia: '╱',
  horizontal: '─',
  vertical: '│',
  rectangulo: '▭',
  posicion: '⇕',
  flecha: '↗',
  texto: '✎',
  medir: '⇔',
}

const ORDEN: Herramienta[] = [
  'ninguna',
  'tendencia',
  'horizontal',
  'vertical',
  'rectangulo',
  'posicion',
  'flecha',
  'texto',
  'medir',
]

export function BarraDibujos({
  herramienta,
  onHerramienta,
  color,
  onColor,
  cuantos,
  haySeleccion,
  onBorrarSeleccion,
  onBorrarTodo,
  onDeshacer,
}: BarraDibujosProps) {
  return (
    <div className="dibujos">
      <span className="dibujos-titulo">Dibujar</span>

      {ORDEN.map((cual) => (
        <button
          key={cual}
          type="button"
          title={ETIQUETAS[cual]}
          aria-label={ETIQUETAS[cual]}
          className={cual === herramienta ? 'dibujo is-activa' : 'dibujo'}
          onClick={() => onHerramienta(cual === herramienta && cual !== 'ninguna' ? 'ninguna' : cual)}
        >
          <span className="dibujo-simbolo">{SIMBOLOS[cual]}</span>
        </button>
      ))}

      <span className="dibujos-separador" />

      {COLORES.map((tono) => (
        <button
          key={tono}
          type="button"
          title={`Color ${tono}`}
          aria-label={`Color ${tono}`}
          className={tono === color ? 'tono is-activo' : 'tono'}
          style={{ background: tono }}
          onClick={() => onColor(tono)}
        />
      ))}

      <span className="dibujos-separador" />

      <button type="button" className="dibujo-accion" disabled={!cuantos} onClick={onDeshacer} title="Quitar el último">
        Deshacer
      </button>
      <button
        type="button"
        className="dibujo-accion"
        disabled={!haySeleccion}
        onClick={onBorrarSeleccion}
        title="Borrar el dibujo elegido (o la tecla Supr)"
      >
        Borrar elegido
      </button>
      <button type="button" className="dibujo-accion" disabled={!cuantos} onClick={onBorrarTodo} title="Borrar todos">
        Borrar todo
      </button>

      <span className="dibujos-cuenta">
        {cuantos ? `${cuantos} dibujo${cuantos === 1 ? '' : 's'}` : 'sin dibujos'}
        {herramienta !== 'ninguna' && ' · Esc para salir'}
      </span>
    </div>
  )
}
