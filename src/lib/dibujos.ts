// Los dibujos: lo que el usuario pinta encima del gráfico.
//
// Se guardan por HORA y PRECIO (no por píxel ni por índice), así que siguen en su sitio cuando
// se cambia de temporalidad o se recarga la página. El índice de la vela se busca al vuelo con
// una búsqueda binaria sobre los tiempos, que ya vienen ordenados.
//
// La hora es la del servidor del bróker (la misma que trae MetaTrader), en segundos.

export type Herramienta =
  | 'ninguna'
  | 'tendencia'
  | 'horizontal'
  | 'vertical'
  | 'rectangulo'
  | 'posicion'
  | 'flecha'
  | 'texto'
  | 'fibonacci'
  | 'medir'

/** Las que se pueden guardar (medir es pasajera: no se queda en el gráfico). */
export type TipoDibujo = Exclude<Herramienta, 'ninguna' | 'medir'>

export interface Ancla {
  /** Hora del servidor, en segundos. */
  tiempo: number
  precio: number
}

export interface Dibujo {
  id: string
  tipo: TipoDibujo
  puntos: Ancla[]
  color: string
  /** Solo para las notas y el texto. */
  texto?: string
}

/** Herramientas que se completan con un solo clic. */
export const UNA_PUNTA: Herramienta[] = ['horizontal', 'vertical', 'texto']

/**
 * Los niveles del retroceso de Fibonacci, en tanto por uno. Son los que el usuario tenía puestos
 * en TradingView (0 % · 63 % · 75 % · 85 % · 100 %), no la lista clásica.
 */
export const NIVELES_FIB = [0, 0.63, 0.75, 0.85, 1] as const

/**
 * El precio de un nivel del retroceso. El 0 % va SIEMPRE arriba (el precio más alto) y el
 * 100 % abajo, porque el Fibonacci se usa para medir retrocesos: da igual en qué orden se
 * cliquen los dos puntos.
 */
export function precioDeNivelFibonacci(puntos: Ancla[], nivel: number): number {
  const alto = Math.max(puntos[0].precio, puntos[1].precio)
  const bajo = Math.min(puntos[0].precio, puntos[1].precio)
  return alto + (bajo - alto) * nivel
}

export const COLORES = ['#ffffff', '#000000'] as const

export const ETIQUETAS: Record<Herramienta, string> = {
  ninguna: 'Seleccionar',
  tendencia: 'Línea de tendencia',
  horizontal: 'Línea horizontal',
  vertical: 'Línea vertical',
  rectangulo: 'Rectángulo',
  posicion: 'Posición long / short',
  flecha: 'Flecha',
  texto: 'Nota',
  fibonacci: 'Retroceso de Fibonacci',
  medir: 'Medir barras y tiempo',
}

const CLAVE = 'grafico-dibujos'

/** Índice de la vela más cercana a esa hora. Los tiempos vienen ordenados de menor a mayor. */
export function indiceDeTiempo(tiempos: number[], tiempo: number): number {
  if (!tiempos.length) return 0
  let bajo = 0
  let alto = tiempos.length - 1
  while (bajo < alto) {
    const medio = (bajo + alto) >> 1
    if (tiempos[medio] < tiempo) bajo = medio + 1
    else alto = medio
  }
  // Entre `bajo` y el anterior, el que esté más cerca.
  if (bajo > 0 && Math.abs(tiempos[bajo - 1] - tiempo) <= Math.abs(tiempos[bajo] - tiempo)) return bajo - 1
  return bajo
}

/** Convierte el índice de vela en hora, interpolando cuando cae entre dos velas. */
export function tiempoDeIndice(tiempos: number[], indice: number): number {
  if (!tiempos.length) return 0
  const base = Math.floor(indice)
  const fraccion = indice - base
  if (base < 0) return tiempos[0]
  if (base >= tiempos.length - 1) {
    const ultimo = tiempos[tiempos.length - 1]
    const anterior = tiempos[tiempos.length - 2] ?? ultimo
    return Math.round(ultimo + (ultimo - anterior) * fraccion)
  }
  return Math.round(tiempos[base] + (tiempos[base + 1] - tiempos[base]) * fraccion)
}

export function cargarDibujos(simbolo: string): Dibujo[] {
  try {
    const crudo = localStorage.getItem(`${CLAVE}:${simbolo}`)
    if (!crudo) return []
    const datos = JSON.parse(crudo)
    return Array.isArray(datos) ? (datos as Dibujo[]) : []
  } catch {
    return []
  }
}

export function guardarDibujos(simbolo: string, dibujos: Dibujo[]): void {
  try {
    localStorage.setItem(`${CLAVE}:${simbolo}`, JSON.stringify(dibujos))
  } catch {
    // Sin espacio o sin permiso: se sigue trabajando en memoria.
  }
}

export function nuevoId(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`
}

/** Duración legible para la herramienta de medir: "3 h 15 min", "2 d 4 h". */
export function textoDuracion(segundos: number): string {
  const total = Math.abs(Math.round(segundos))
  const dias = Math.floor(total / 86400)
  const horas = Math.floor((total % 86400) / 3600)
  const minutos = Math.floor((total % 3600) / 60)
  if (dias) return `${dias} d ${horas} h`
  if (horas) return `${horas} h ${minutos} min`
  return `${minutos} min`
}

export interface Medida {
  barras: number
  segundos: number
  cambio: number
  porcentaje: number
}

/** Lo que muestra la herramienta de medir, como la regla de TradingView. */
export function medirEntre(a: Ancla, b: Ancla, segundosPorVela: number): Medida {
  const segundos = Math.abs(b.tiempo - a.tiempo)
  return {
    barras: segundosPorVela > 0 ? Math.round(segundos / segundosPorVela) : 0,
    segundos,
    cambio: b.precio - a.precio,
    porcentaje: a.precio ? ((b.precio - a.precio) / a.precio) * 100 : 0,
  }
}
