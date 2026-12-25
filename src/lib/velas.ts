// Velas y datos: tipos, carga del histórico exportado y seguimiento en vivo.

export interface Vela {
  time: number
  open: number
  high: number
  low: number
  close: number
  volume?: number
}

export type Temporalidad = '1m' | '5m' | '15m' | '1h' | '2h' | '4h' | 'D' | 'S' | 'M'

export const TEMPORALIDADES: { id: Temporalidad; etiqueta: string }[] = [
  { id: '1m', etiqueta: '1m' },
  { id: '5m', etiqueta: '5m' },
  { id: '15m', etiqueta: '15m' },
  { id: '1h', etiqueta: '1h' },
  { id: '2h', etiqueta: '2h' },
  { id: '4h', etiqueta: '4h' },
  { id: 'D', etiqueta: 'D' },
  { id: 'S', etiqueta: 'S' },
  { id: 'M', etiqueta: 'M' },
]

export interface ResumenExport {
  symbol: string
  /** Nombre limpio con el que se guardaron los archivos (el símbolo puede traer # u otros). */
  slug?: string
  broker: string
  generado: string
  velas: Record<string, number>
}

/** Mismo criterio que usa scripts/exportar-velas.py para nombrar los archivos. */
export function limpiarSimbolo(simbolo: string): string {
  return simbolo.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'simbolo'
}

export interface Latido {
  generado: string
  symbol: string
  /** Última vela de cada temporalidad (la que se está formando). */
  ultimas: Record<string, Vela>
  bid?: number
  ask?: number
  spread?: number
}

/** Nombre del símbolo tal como se muestra en pantalla. */
export function nombreVisible(simbolo: string): string {
  return /^GOLD/i.test(simbolo) ? 'XAUUSD' : simbolo
}

async function leerJson<T>(ruta: string): Promise<T | null> {
  try {
    const respuesta = await fetch(ruta, { cache: 'no-store' })
    if (!respuesta.ok) return null
    return (await respuesta.json()) as T
  } catch {
    return null
  }
}

export function cargarResumen(): Promise<ResumenExport | null> {
  return leerJson<ResumenExport>('/data/resumen.json')
}

export function cargarVelas(nombreArchivo: string, temporalidad: Temporalidad): Promise<Vela[] | null> {
  return leerJson<Vela[]>(`/data/${nombreArchivo}_${temporalidad}.json`)
}

export function leerLatido(): Promise<Latido | null> {
  return leerJson<Latido>('/data/vivo.json')
}

/**
 * Mete la última vela en la serie: si es la misma vela (mismo tiempo) la reemplaza
 * —así "se mueve" mientras se forma— y si es nueva la añade.
 */
export function aplicarVela(serie: Vela[], vela: Vela): Vela[] {
  if (!serie.length) return [vela]
  const ultima = serie[serie.length - 1]
  if (vela.time === ultima.time) return [...serie.slice(0, -1), vela]
  if (vela.time > ultima.time) return [...serie, vela]
  const copia = [...serie]
  const indice = copia.findIndex((item) => item.time === vela.time)
  if (indice >= 0) copia[indice] = vela
  return copia
}

/** Formato de precio con los decimales que usa el activo. */
export function formatearPrecio(valor: number | undefined): string {
  if (valor === undefined || !Number.isFinite(valor)) return '—'
  return valor.toLocaleString('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}
