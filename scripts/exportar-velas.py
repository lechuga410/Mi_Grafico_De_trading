"""Exporta velas reales de XAUUSD desde MetaTrader 5 a public/data/.

Solo lectura: lee el terminal y escribe archivos locales. No manda órdenes.

    python scripts/exportar-velas.py
    python scripts/exportar-velas.py --simbolo XAUUSD --1m 20000
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import sys
import time
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
SALIDA = RAIZ / "public" / "data"


def escribir(ruta: Path, texto: str, intentos: int = 12) -> bool:
    """Escribe aguantando los bloqueos de OneDrive. Devuelve False si no pudo, nunca lanza.

    Este proyecto vive dentro de OneDrive, que abre el archivo justo mientras se reemplaza, y en
    Windows eso da PermissionError [WinError 5] en os.replace. Antes eso mataba el bucle en vivo:
    el exportador se apagaba solo cada pocos minutos y el gráfico se quedaba congelado sin que
    nadie se enterara. Ahora se reintenta con espera creciente y, si aun así no se puede
    reemplazar, se escribe directo (perder la atomicidad es mejor que quedarse sin latido); el
    que lee reintenta y descarta lo que esté a medias.
    """
    temporal = ruta.with_suffix(ruta.suffix + ".tmp")
    for intento in range(1, intentos + 1):
        try:
            temporal.write_text(texto, encoding="utf-8")
            os.replace(temporal, ruta)
            return True
        except PermissionError:
            time.sleep(min(0.3 * intento, 2.0))
    try:
        ruta.write_text(texto, encoding="utf-8")
        return True
    except OSError as error:
        print(f"aviso: no pude escribir {ruta.name} ({error}); sigo igual")
        return False

# temporalidad -> constante de MT5. Se piden 90.000 velas: es el MÁXIMO que entrega el terminal
# (con 100.000 devuelve "sin datos"), así que son "todas las que da MT5" para cada temporalidad.
TIEMPOS = {
    "1m": ("TIMEFRAME_M1", 90000),
    "5m": ("TIMEFRAME_M5", 90000),
    "15m": ("TIMEFRAME_M15", 90000),
    "1h": ("TIMEFRAME_H1", 90000),
    "2h": ("TIMEFRAME_H2", 90000),
    "4h": ("TIMEFRAME_H4", 90000),
    "D": ("TIMEFRAME_D1", 90000),
    "S": ("TIMEFRAME_W1", 90000),
    "M": ("TIMEFRAME_MN1", 90000),
}


def main() -> int:
    parser = argparse.ArgumentParser(description="Exporta velas de MetaTrader 5 a JSON.")
    parser.add_argument("--simbolo", default="XAUUSD")
    parser.add_argument("--salida", default=str(SALIDA))
    parser.add_argument("--bucle", type=int, default=0, help="segundos entre lecturas en vivo (0 = una sola pasada)")
    args = parser.parse_args()

    try:
        import MetaTrader5 as mt5
    except ImportError:
        sys.exit("Falta el paquete: python -m pip install MetaTrader5")

    if not mt5.initialize():
        sys.exit(f"No se pudo hablar con MetaTrader 5: {mt5.last_error()}. ¿Está el terminal abierto?")

    try:
        info = mt5.symbol_info(args.simbolo)
        # Cada broker nombra el oro a su manera (XM usa GOLD#, otros XAUUSDm, GOLD, ...).
        if info is None:
            candidatos = [
                simbolo.name
                for simbolo in (mt5.symbols_get() or [])
                if simbolo.name.upper().startswith(("XAUUSD", "GOLD"))
            ]
            if not candidatos:
                sys.exit(f"No encontré el símbolo {args.simbolo} ni un equivalente de oro en este terminal.")
            args.simbolo = next((nombre for nombre in candidatos if nombre in ("GOLD#", "XAUUSD", "GOLD")), candidatos[0])
            info = mt5.symbol_info(args.simbolo)
            print(f"aviso: {args.simbolo} (el oro de este broker)")
        if info is None:
            sys.exit(f"El símbolo {args.simbolo} no existe en este terminal.")
        if not info.visible:
            mt5.symbol_select(args.simbolo, True)

        destino = Path(args.salida)
        destino.mkdir(parents=True, exist_ok=True)
        # El símbolo puede traer caracteres que rompen una URL (# en GOLD#): se usa un nombre limpio
        # y se deja declarado en resumen.json para que la página no tenga que adivinarlo.
        slug = re.sub(r"[^A-Za-z0-9]+", "_", args.simbolo).strip("_") or "simbolo"
        resumen = {}
        for tf, (constante, cuantas) in TIEMPOS.items():
            velas = mt5.copy_rates_from_pos(args.simbolo, getattr(mt5, constante), 0, cuantas)
            if velas is None or len(velas) == 0:
                print(f"{tf}: sin datos")
                continue
            serie = [
                {
                    "time": int(v["time"]),
                    "open": float(v["open"]),
                    "high": float(v["high"]),
                    "low": float(v["low"]),
                    "close": float(v["close"]),
                    "volume": int(v["tick_volume"]),
                }
                for v in velas
            ]
            archivo = destino / f"{slug}_{tf}.json"
            escribir(archivo, json.dumps(serie))
            resumen[tf] = len(serie)
            print(f"{tf}: {len(serie)} velas -> {archivo.name} ({archivo.stat().st_size / 1024:.0f} KB)")

        # Horario de sesiones: el paquete de Python NO lo expone (no existe symbol_info_session_*).
        # Las pausas reales se derivan de los propios huecos de las velas, en el gráfico.
        escribir(
            destino / "resumen.json",
            json.dumps(
                {
                    "symbol": args.simbolo,
                    "slug": slug,
                    "broker": mt5.account_info().company,
                    "generado": dt.datetime.now().isoformat(timespec="seconds"),
                    "velas": resumen,
                },
                ensure_ascii=False,
                indent=2,
            ),
        )

        if args.bucle <= 0:
            print("histórico listo ✓")
            return 0

        # Modo en vivo: deja en vivo.json la última vela de cada temporalidad (la que se forma).
        print(f"histórico listo ✓ · en vivo cada {args.bucle} s (Ctrl+C para parar)")
        punto = mt5.symbol_info(args.simbolo).point or 1
        while True:
            try:
                ultimas = {}
                for tf, (constante, _) in TIEMPOS.items():
                    velas = mt5.copy_rates_from_pos(args.simbolo, getattr(mt5, constante), 0, 2)
                    if velas is None or len(velas) == 0:
                        continue
                    v = velas[-1]
                    ultimas[tf] = {
                        "time": int(v["time"]),
                        "open": float(v["open"]),
                        "high": float(v["high"]),
                        "low": float(v["low"]),
                        "close": float(v["close"]),
                        "volume": int(v["tick_volume"]),
                    }
                tick = mt5.symbol_info_tick(args.simbolo)
                latido = {
                    "generado": dt.datetime.now().isoformat(timespec="seconds"),
                    "symbol": args.simbolo,
                    "ultimas": ultimas,
                    "bid": float(tick.bid) if tick else None,
                    "ask": float(tick.ask) if tick else None,
                    "spread": int(round((tick.ask - tick.bid) / punto)) if tick else None,
                    # Hora del SERVIDOR del broker (va 8 h adelantada respecto a esta PC con XM).
                    # La necesita el contador de cierre de vela: con la hora local saldría mal.
                    "server_now": int(tick.time) if tick else None,
                }
                escribir(destino / "vivo.json", json.dumps(latido))
            except Exception as error:  # noqa: BLE001
                # Una vuelta mala (MT5 ocupado, archivo bloqueado...) no puede apagar el latido.
                print(f"aviso: falló una lectura en vivo ({type(error).__name__}: {error}); sigo")
            time.sleep(args.bucle)
    finally:
        mt5.shutdown()


if __name__ == "__main__":
    raise SystemExit(main())
