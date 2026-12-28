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

const SEGUNDOS: Record<Temporalidad, number> = {
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '1h': 3600,
  '2h': 7200,
  '4h': 14400,
  D: 86400,
  S: 604800,
  M: 2592000,
}

/** Segundos que dura una vela de esa temporalidad. */
export function segundosDe(temporalidad: Temporalidad): number {
  return SEGUNDOS[temporalidad] ?? 900
}

export interface ResumenPausas {
  /** Cuántos huecos hay (cada uno es un cierre del mercado). */
  huecos: number
  /** Duración típica, en segundos (el cierre diario). */
  tipica: number
  /** El hueco más largo (fin de semana o festivo), en segundos. */
  mayor: number
  /** El hueco más largo con sus horas de cierre y reapertura. */
  ejemplo: { cierra: number; abre: number } | null
}

/**
 * Las pausas del mercado se miden de los propios datos: si entre dos velas hay un salto mayor
 * que dos intervalos, ahí el mercado estuvo cerrado. Es la única fuente fiable que da el
 * terminal (el paquete de Python no expone el horario de sesiones).
 */
export function resumenPausas(velas: Vela[], temporalidad: Temporalidad): ResumenPausas {
  const paso = segundosDe(temporalidad)
  const saltos: { salto: number; cierra: number; abre: number }[] = []

  for (let indice = 1; indice < velas.length; indice++) {
    const salto = velas[indice].time - velas[indice - 1].time
    if (salto > paso * 2) {
      saltos.push({ salto, cierra: velas[indice - 1].time + paso, abre: velas[indice].time })
    }
  }
  if (!saltos.length) return { huecos: 0, tipica: 0, mayor: 0, ejemplo: null }

  const ordenados = [...saltos].sort((a, b) => a.salto - b.salto)
  const tipica = ordenados[Math.floor(ordenados.length / 2)].salto
  const peor = ordenados[ordenados.length - 1]
  return { huecos: saltos.length, tipica, mayor: peor.salto, ejemplo: { cierra: peor.cierra, abre: peor.abre } }
}

/** Hora del servidor del bróker: MT5 entrega la hora del servidor, así que se muestra tal cual (UTC). */
export function horaServidor(timestamp: number): string {
  const fecha = new Date(timestamp * 1000)
  const dias = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb']
  const dos = (valor: number) => String(valor).padStart(2, '0')
  return `${dias[fecha.getUTCDay()]} ${dos(fecha.getUTCHours())}:${dos(fecha.getUTCMinutes())}`
}

/** Duración legible: "1,2 h" o "2 d 1 h". */
export function duracionLarga(segundos: number): string {
  if (!segundos) return '—'
  if (segundos < 3600) return `${Math.round(segundos / 60)} min`
  if (segundos < 86400) return `${(segundos / 3600).toLocaleString('es-CO', { maximumFractionDigits: 1 })} h`
  const dias = Math.floor(segundos / 86400)
  const horas = Math.round((segundos % 86400) / 3600)
  return horas ? `${dias} d ${horas} h` : `${dias} d`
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
  /**
   * Hora del servidor del broker en segundos. No es la hora local: con XM va 8 h adelantada, así
   * que el contador de cierre de vela tiene que usar esto y no Date.now().
   */
  server_now?: number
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
