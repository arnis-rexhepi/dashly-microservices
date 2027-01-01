"""Runs the courier simulator: `python -m delivery.simulator`."""

import asyncio
import json
import random
import signal
from pathlib import Path

from delivery.eta import Vehicle
from delivery.logging import configure_logging, get_logger
from delivery.simulator.bot import CourierBot
from delivery.simulator.config import SimulatorSettings
from delivery.simulator.gateway import GatewayClient

log = get_logger("courier-simulator")

FALLBACK_VEHICLES = (Vehicle.SCOOTER, Vehicle.BICYCLE, Vehicle.CAR)


def seeded_vehicles(seed_file: Path) -> dict[str, Vehicle]:
    """Vehicle of each demo courier account, by e-mail, from the demo data (if available)."""
    try:
        data = json.loads(seed_file.read_text(encoding="utf-8"))
    except OSError, ValueError:
        return {}
    return {
        user["email"]: Vehicle(user["vehicle"])
        for user in data.get("users", [])
        if user.get("role") == "courier" and user.get("vehicle") in set(Vehicle)
    }


async def run(settings: SimulatorSettings) -> None:
    """Starts one bot per demo courier and runs until SIGTERM or SIGINT."""
    stop = asyncio.Event()
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGTERM, signal.SIGINT):
        loop.add_signal_handler(sig, stop.set)

    vehicles = seeded_vehicles(settings.simulator_seed_file)
    clients: list[GatewayClient] = []
    bots: list[CourierBot] = []
    for n in range(1, settings.simulator_couriers + 1):
        email = f"courier{n}@dashly.test"
        client = GatewayClient(settings.gateway_url, email, settings.demo_user_password)
        vehicle = vehicles.get(email, FALLBACK_VEHICLES[n % len(FALLBACK_VEHICLES)])
        clients.append(client)
        # A per-bot seed keeps each bot's choices independent of the others.
        bots.append(CourierBot(email, vehicle, settings, client, random.Random()))

    log.info("simulator started", couriers=len(bots), gateway=settings.gateway_url)
    try:
        async with asyncio.TaskGroup() as group:
            for index, bot in enumerate(bots):
                group.create_task(_start_later(bot, stop, index * 0.5))
    finally:
        for client in clients:
            await client.close()
        log.info("simulator stopped")


async def _start_later(bot: CourierBot, stop: asyncio.Event, delay: float) -> None:
    # Stagger the bots so they do not all sign in in the same instant.
    await asyncio.sleep(delay)
    await bot.run(stop)


def main() -> None:
    """Entry point."""
    settings = SimulatorSettings()
    configure_logging("courier-simulator", settings.log_level)
    asyncio.run(run(settings))


if __name__ == "__main__":
    main()
