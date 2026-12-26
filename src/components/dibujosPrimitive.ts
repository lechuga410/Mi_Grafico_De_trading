// El dibujante: una primitiva de la serie que pinta los dibujos del usuario sobre el gráfico.
//
// Va dentro del propio gráfico (no es una capa encima), así que se mueve con el zoom y el paneo
// sin recalcular nada a mano: en cada cuadro la librería pide el dibujado y aquí se traducen
// hora y precio a píxeles.

import type { CanvasRenderingTarget2D } from 'fancy-canvas'
import type {
  IChartApi,
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesApi,
  ISeriesPrimitive,
  PrimitivePaneViewZOrder,
  SeriesAttachedParameter,
  Time,
} from 'lightweight-charts'
import {
  indiceDeTiempo,
  medirEntre,
  NIVELES_FIB,
  precioDeNivelFibonacci,
  textoDuracion,
  type Ancla,
  type Dibujo,
} from '../lib/dibujos'

export interface Punto {
  x: number
  y: number
}

/** Lo que se está midiendo ahora mismo (la herramienta de medir no se guarda). */
export interface MedicionActiva {
  desde: Ancla
  hasta: Ancla
  segundosPorVela: number
}

const R = 4

function linea(ctx: CanvasRenderingContext2D, a: Punto, b: Punto) {
  ctx.beginPath()
  ctx.moveTo(a.x, a.y)
  ctx.lineTo(b.x, b.y)
  ctx.stroke()
}

function punteada(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number) {
  ctx.save()
  ctx.setLineDash([4, 4])
  linea(ctx, { x: x1, y: y1 }, { x: x2, y: y2 })
  ctx.restore()
}

/** Pinta los dibujos guardados y, si hay, la medición en curso. */
class Pintor implements IPrimitivePaneRenderer {
  private readonly dibujos: Dibujo[]
  private readonly seleccionado: string | null
  private readonly medicion: MedicionActiva | null
  private readonly aPunto: (ancla: Ancla) => Punto | null
  private readonly ancho: number
  private readonly alto: number
  /** El color de TODOS los dibujos: lo pone el tema (blanco en oscuro, negro en claro). */
  private readonly color: string

  constructor(
    dibujos: Dibujo[],
    seleccionado: string | null,
    medicion: MedicionActiva | null,
    aPunto: (ancla: Ancla) => Punto | null,
    ancho: number,
    alto: number,
    color: string,
  ) {
    this.dibujos = dibujos
    this.seleccionado = seleccionado
    this.medicion = medicion
    this.aPunto = aPunto
    this.ancho = ancho
    this.alto = alto
    this.color = color
  }

  draw(target: CanvasRenderingTarget2D): void {
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      ctx.save()
      ctx.lineWidth = 2
      ctx.font = '600 11px Inter, Segoe UI, sans-serif'
      ctx.textBaseline = 'middle'

      for (const dibujo of this.dibujos) {
        const puntos = dibujo.puntos.map((ancla) => this.aPunto(ancla))
        if (puntos.some((punto) => punto === null)) continue
        const [a, b] = puntos as Punto[]
        this.pintaDibujo(ctx, dibujo, a, b, mediaSize.width)

        if (dibujo.id === this.seleccionado) {
          // Tiradores cuadrados, como los de TradingView: se agarran para estirar la figura.
          ctx.save()
          ctx.strokeStyle = '#ffffff'
          ctx.fillStyle = this.color
          ctx.lineWidth = 1.5
          for (const tirador of manejadores(dibujo, [a, b], this.ancho, this.alto)) {
            ctx.fillRect(tirador.x - LADO / 2, tirador.y - LADO / 2, LADO, LADO)
            ctx.strokeRect(tirador.x - LADO / 2, tirador.y - LADO / 2, LADO, LADO)
          }
          ctx.restore()
        }
      }

      if (this.medicion) this.pintaMedicion(ctx, this.medicion)

      ctx.restore()
    })
  }

  private pintaDibujo(ctx: CanvasRenderingContext2D, dibujo: Dibujo, a: Punto, b: Punto, ancho: number) {
    ctx.strokeStyle = this.color
    ctx.fillStyle = `${this.color}2e`

    switch (dibujo.tipo) {
      case 'horizontal': {
        linea(ctx, { x: 0, y: a.y }, { x: ancho, y: a.y })
        this.etiqueta(ctx, dibujo.color, ancho - 6, a.y, dibujo.puntos[0].precio.toFixed(2), 'right')
        break
      }
      case 'vertical': {
        punteada(ctx, a.x, 0, a.x, this.alto)
        break
      }
      case 'tendencia': {
        linea(ctx, a, b)
        for (const punto of [a, b]) {
          ctx.beginPath()
          ctx.arc(punto.x, punto.y, R, 0, Math.PI * 2)
          ctx.fill()
        }
        break
      }
      case 'flecha': {
        linea(ctx, a, b)
        const angulo = Math.atan2(b.y - a.y, b.x - a.x)
        ctx.beginPath()
        ctx.moveTo(b.x, b.y)
        ctx.lineTo(b.x - 12 * Math.cos(angulo - 0.4), b.y - 12 * Math.sin(angulo - 0.4))
        ctx.lineTo(b.x - 12 * Math.cos(angulo + 0.4), b.y - 12 * Math.sin(angulo + 0.4))
        ctx.closePath()
        ctx.fill()
        break
      }
      case 'rectangulo': {
        const x = Math.min(a.x, b.x)
        const y = Math.min(a.y, b.y)
        ctx.fillRect(x, y, Math.abs(b.x - a.x), Math.abs(a.y - b.y))
        ctx.strokeRect(x, y, Math.abs(b.x - a.x), Math.abs(a.y - b.y))
        break
      }
      case 'posicion': {
        const arriba = b.y < a.y
        // La ganancia va por encima de la entrada y la pérdida por debajo, como en TradingView.
        const techo = Math.min(a.y, b.y)
        const piso = Math.max(a.y, b.y)
        ctx.fillStyle = `${dibujo.color}30`
        ctx.fillRect(a.x, techo, b.x - a.x, piso - techo)
        ctx.strokeRect(a.x, techo, b.x - a.x, piso - techo)
        ctx.save()
        ctx.setLineDash([5, 4])
        linea(ctx, { x: a.x, y: a.y }, { x: a.x + Math.abs(b.x - a.x), y: a.y })
        ctx.restore()

        const desde = dibujo.puntos[0].precio
        const hasta = dibujo.puntos[1].precio
        const cambio = ((hasta - desde) / desde) * 100
        this.etiqueta(
          ctx,
          dibujo.color,
          a.x + 6,
          techo + 12,
          `${arriba ? 'LONG' : 'SHORT'} ${cambio >= 0 ? '+' : ''}${cambio.toFixed(2)} %`,
          'left',
        )
        break
      }
      case 'fibonacci': {
        // Retroceso: una línea horizontal en cada nivel, pero SOLO entre los dos puntos que se
        // marcan (no de lado a lado), con su etiqueta en medio. Como el TradingView original.
        const [primero] = dibujo.puntos
        const desdeX = Math.min(a.x, b.x)
        const hastaX = Math.max(a.x, b.x)
        const xEtiqueta = Math.min(Math.max((desdeX + hastaX) / 2, 46), ancho - 46)
        for (const nivel of NIVELES_FIB) {
          const precio = precioDeNivelFibonacci(dibujo.puntos, nivel)
          const punto = this.aPunto({ tiempo: primero.tiempo, precio })
          if (!punto) continue
          linea(ctx, { x: desdeX, y: punto.y }, { x: hastaX, y: punto.y })
          ctx.textAlign = 'center'
          ctx.fillText(`${(nivel * 100).toFixed(2)}%`, xEtiqueta, punto.y - 8)
        }
        break
      }
      case 'texto': {
        const texto = dibujo.texto ?? ''
        const anchoTexto = ctx.measureText(texto).width
        ctx.fillStyle = `${dibujo.color}22`
        ctx.fillRect(a.x, a.y - 11, anchoTexto + 16, 22)
        ctx.strokeRect(a.x, a.y - 11, anchoTexto + 16, 22)
        ctx.fillStyle = dibujo.color
        ctx.textAlign = 'left'
        ctx.fillText(texto, a.x + 8, a.y)
        break
      }
    }
  }

  private pintaMedicion(ctx: CanvasRenderingContext2D, medicion: MedicionActiva) {
    const desde = this.aPunto(medicion.desde)
    const hasta = this.aPunto(medicion.hasta)
    if (!desde || !hasta) return

    const medida = medirEntre(medicion.desde, medicion.hasta, medicion.segundosPorVela)
    const sube = medida.cambio >= 0
    const color = sube ? '#26a69a' : '#ef5350'

    ctx.save()
    ctx.strokeStyle = color
    ctx.fillStyle = sube ? 'rgba(38, 166, 154, 0.18)' : 'rgba(239, 83, 80, 0.18)'
    ctx.setLineDash([5, 4])
    const x = Math.min(desde.x, hasta.x)
    const y = Math.min(desde.y, hasta.y)
    ctx.fillRect(x, y, Math.abs(hasta.x - desde.x), Math.abs(hasta.y - desde.y))
    ctx.strokeRect(x, y, Math.abs(hasta.x - desde.x), Math.abs(hasta.y - desde.y))
    ctx.restore()

    const lineas = [
      `${medida.barras.toLocaleString('es-CO')} barras`,
      textoDuracion(medida.segundos),
      `${medida.cambio >= 0 ? '+' : ''}${medida.cambio.toFixed(2)} (${medida.porcentaje.toFixed(2)} %)`,
    ]
    const ancho = Math.max(...lineas.map((linea) => ctx.measureText(linea).width)) + 18
    const alto = lineas.length * 16 + 12
    let cajaX = hasta.x + 12
    let cajaY = hasta.y - alto - 12
    if (cajaX + ancho > this.ancho) cajaX = hasta.x - ancho - 12
    if (cajaY < 0) cajaY = hasta.y + 12

    ctx.save()
    ctx.fillStyle = 'rgba(10, 16, 23, 0.92)'
    ctx.fillRect(cajaX, cajaY, ancho, alto)
    ctx.strokeStyle = color
    ctx.lineWidth = 1
    ctx.strokeRect(cajaX, cajaY, ancho, alto)
    ctx.fillStyle = '#e6eef8'
    ctx.textAlign = 'left'
    lineas.forEach((linea, indice) => {
      ctx.fillText(linea, cajaX + 9, cajaY + 14 + indice * 16)
    })
    ctx.restore()
  }

  private etiqueta(
    ctx: CanvasRenderingContext2D,
    color: string,
    x: number,
    y: number,
    texto: string,
    alineacion: CanvasTextAlign,
  ) {
    ctx.save()
    ctx.textAlign = alineacion
    const ancho = ctx.measureText(texto).width + 12
    const cajaX = alineacion === 'right' ? x - ancho + 6 : x - 6
    ctx.fillStyle = color
    ctx.fillRect(cajaX, y - 9, ancho, 18)
    ctx.fillStyle = '#0b1017'
    ctx.fillText(texto, alineacion === 'right' ? x : x, y)
    ctx.restore()
  }
}

/** Dónde va cada tirador del dibujo (los cuadritos que se agarran para estirarlo). */
export function manejadores(dibujo: Dibujo, puntos: Punto[], ancho: number, alto: number): Punto[] {
  if (dibujo.tipo === 'horizontal') return [{ x: ancho / 2, y: puntos[0].y }]
  if (dibujo.tipo === 'vertical') return [{ x: puntos[0].x, y: alto / 2 }]
  if (dibujo.puntos.length === 1) return [puntos[0]]
  return [puntos[0], puntos[1]]
}

/** Cuadritos de agarre, para saber cuál se está agarrando. */
const LADO = 7

class Vista implements IPrimitivePaneView {
  private readonly pintor: Pintor

  constructor(pintor: Pintor) {
    this.pintor = pintor
  }

  renderer(): IPrimitivePaneRenderer {
    return this.pintor
  }

  zOrder(): PrimitivePaneViewZOrder {
    return 'top'
  }
}

export class DibujosPrimitive implements ISeriesPrimitive<Time> {
  private dibujos: Dibujo[] = []
  private seleccionado: string | null = null
  private medicion: MedicionActiva | null = null
  private tiempos: number[] = []
  /** Color de los dibujos, puesto por el tema. */
  private color = '#ffffff'
  /** Posición de cada vela dentro de lo pintado (los huecos de las pausas desplazan posiciones). */
  private indices: number[] = []
  private chart: IChartApi | null = null
  private series: ISeriesApi<'Candlestick'> | null = null
  private pedirRedibujado: (() => void) | null = null
  private ancho = 0
  private alto = 0

  /** Hora y precio -> píxeles. Devuelve null si esa hora no está en pantalla. */
  aPunto(ancla: Ancla): Punto | null {
    if (!this.chart || !this.series) return null
    const indiceVela = indiceDeTiempo(this.tiempos, ancla.tiempo)
    // La posición real dentro de la serie, que incluye los huecos de las pausas.
    const logico = this.indices[indiceVela] ?? indiceVela
    const x = this.chart.timeScale().logicalToCoordinate(logico as never)
    const y = this.series.priceToCoordinate(ancla.precio)
    if (x === null || y === null) return null
    return { x, y }
  }

  /** Píxeles -> hora y precio (para crear dibujos con el mouse). */
  aAncla(x: number, y: number): Ancla | null {
    if (!this.chart || !this.series) return null
    const logico = this.chart.timeScale().coordinateToLogical(x)
    const precio = this.series.coordinateToPrice(y)
    if (logico === null || precio === null || !this.tiempos.length) return null

    // Se busca la vela cuya posición en la serie esté más cerca de donde se hizo clic.
    const posicion = logico as number
    let indiceVela = indiceDeTiempo(this.indices.length ? this.indices : this.tiempos, posicion)
    indiceVela = Math.max(0, Math.min(this.tiempos.length - 1, indiceVela))
    const tiempo = this.tiempos[indiceVela]
    return { tiempo, precio: precio as number }
  }

  attached(parametro: SeriesAttachedParameter<Time>): void {
    this.chart = parametro.chart
    this.series = parametro.series as ISeriesApi<'Candlestick'>
    this.pedirRedibujado = parametro.requestUpdate
  }

  detached(): void {
    this.chart = null
    this.series = null
    this.pedirRedibujado = null
  }

  paneViews(): readonly IPrimitivePaneView[] {
    return [new Vista(this.pintor())]
  }

  updateAllViews(): void {
    if (this.chart) {
      const ancho = this.chart.timeScale().width()
      this.ancho = ancho
      this.alto = this.chart.panes()[0]?.getHeight?.() ?? 0
    }
  }

  private pintor(): Pintor {
    return new Pintor(
      this.dibujos,
      this.seleccionado,
      this.medicion,
      (ancla) => this.aPunto(ancla),
      this.ancho,
      this.alto,
      this.color,
    )
  }

  /** Tamaño del área de dibujo, para colocar los tiradores de las líneas horizontales y verticales. */
  medidas(): { ancho: number; alto: number } {
    return { ancho: this.ancho, alto: this.alto }
  }

  /** El tema manda el color: blancos sobre fondo oscuro, negros sobre claro. */
  setColor(color: string): void {
    this.color = color
    this.pedirRedibujado?.()
  }

  setDatos(dibujos: Dibujo[], seleccionado: string | null, tiempos: number[], indices: number[]): void {
    this.dibujos = dibujos
    this.seleccionado = seleccionado
    this.tiempos = tiempos
    this.indices = indices
    this.pedirRedibujado?.()
  }

  setMedicion(medicion: MedicionActiva | null): void {
    this.medicion = medicion
    this.pedirRedibujado?.()
  }
}

/** Los segundos que dura una vela de esa temporalidad, para contar barras al medir. */
export function segundosPorVela(tiempos: number[]): number {
  if (tiempos.length < 2) return 0
  let suma = 0
  let cuentas = 0
  for (let indice = tiempos.length - 1; indice > 0 && cuentas < 5; indice--) {
    const salto = tiempos[indice] - tiempos[indice - 1]
    if (salto > 0) {
      suma += salto
      cuentas++
    }
  }
  return cuentas ? Math.round(suma / cuentas) : 0
}
