# Mi Gráfico de Trading

Gráfico de velas para operar XAUUSD, con **datos reales de tu MetaTrader 5** y el mismo motor de
dibujo que usa TradingView.

Hecho para lo que de verdad uso: **velas**, **nueve temporalidades** y **el gráfico andando en vivo**
mientras el terminal esté abierto. Sin miles de funciones que nunca toqué.

## Qué trae (fase 1)

- **Velas** de tu broker, con cuerpo, mechas y **volumen** debajo.
- **Temporalidades:** `1m` `5m` `15m` `1h` `2h` `4h` `D` `S` `M` — todas nativas de MetaTrader 5.
- **Crosshair** con precio y fecha, **zoom** con la rueda, **paneo** arrastrando y **escalas**
  automáticas: eso lo pone la librería.
- **En vivo:** la vela en formación se actualiza cada 2 segundos, con `bid`, `ask` y `spread`.
- **Precio grande** arriba con el cambio y el porcentaje.

## Cómo se usa

Necesita **MetaTrader 5 abierto y con sesión**.

```bash
# 1) Dependencias (una vez)
npm install
python -m pip install MetaTrader5

# 2) Traer las velas de tu terminal (histórico)
python scripts/exportar-velas.py

# 3) Gráfico en vivo: exporta y sigue leyendo cada 2 segundos
python scripts/exportar-velas.py --bucle 2

# 4) En otra terminal, la página
npm run dev
```

Abre la dirección que imprime Vite (por defecto `http://localhost:5173`).

> El símbolo del oro cambia según el broker. Este terminal usa **`GOLD#`** (XM) y el script lo
> detecta solo: si no encuentras `XAUUSD`, busca el nombre real y pásalo con `--simbolo`.

## Cómo está hecho

| Pieza | Qué hace |
|---|---|
| `scripts/exportar-velas.py` | Lee MetaTrader 5 con el paquete oficial y escribe las velas en `public/data/` |
| `src/lib/velas.ts` | Tipos, carga y el pegamento de la vela en vivo |
| `src/components/Grafico.tsx` | El gráfico sobre Lightweight Charts v5 |
| `src/App.tsx` | Barra de precio, temporalidades y seguimiento |

**Solo lectura:** el script lee el terminal y escribe archivos; no hay una sola llamada para enviar
órdenes.

## Lo que sigue

- **Fase 2:** barra de dibujo (tendencia, horizontales, canal, rectángulo, posiciones long/short,
  texto, flecha, pincel, notas, medir barras y tiempo) y los dibujos guardados.
- **Fase 3:** perfiles de volumen, indicadores en panel aparte y avisos cuando el precio cruza un
  dibujo.

Para guardar los dibujos usaremos un proyecto **aparte** de Supabase, con retención acotada de velas.

## Crédito

El gráfico usa **Lightweight Charts™** de [TradingView](https://www.tradingview.com/), bajo licencia
Apache-2.0. El logotipo de atribución se muestra en el propio gráfico.
