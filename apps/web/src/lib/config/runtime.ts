/**
 * Settings read from the environment when the server handles a request, not when
 * the app is built, so one Docker image can run against any gateway.
 * Reading through `process.env[name]` with a variable keeps Next.js from inlining
 * the build-time value.
 */
function readEnv(name: string): string | undefined {
  const value = process.env[name];
  return value && value.trim() !== '' ? value.trim() : undefined;
}

export interface ToolLinks {
  grafana: string;
  jaeger: string;
  rabbitmq: string;
  apiDocs: string;
}

/** Where map tiles come from. Swappable because tile providers change their terms. */
export interface MapTiles {
  url: string;
  attribution: string;
  /** Tone the tiles down to the app's palette; only for the default OpenStreetMap tiles. */
  muted: boolean;
}

/** Settings the browser needs. Nothing secret may go in here. */
export interface PublicRuntimeConfig {
  wsUrl: string;
  demoMode: boolean;
  tools: ToolLinks;
  mapTiles: MapTiles;
}

// OpenStreetMap's own tiles need no API key and are fine for light use. Point
// MAP_TILE_URL at a keyed provider (CARTO, Stadia, MapTiler) for real traffic.
const DEFAULT_TILES = {
  url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
};

/** Reads the browser-facing settings. Call only on the server. */
export function readPublicRuntimeConfig(): PublicRuntimeConfig {
  return {
    wsUrl: readEnv('NEXT_PUBLIC_WS_URL') ?? 'ws://localhost:8080/api/ws',
    demoMode: readEnv('NEXT_PUBLIC_DEMO_MODE') === 'true',
    tools: {
      grafana: readEnv('GRAFANA_URL') ?? 'http://localhost:3001',
      jaeger: readEnv('JAEGER_URL') ?? 'http://localhost:16686',
      rabbitmq: readEnv('RABBITMQ_UI_URL') ?? 'http://localhost:15672',
      apiDocs: readEnv('API_DOCS_URL') ?? '/api/docs',
    },
    mapTiles: {
      url: readEnv('MAP_TILE_URL') ?? DEFAULT_TILES.url,
      attribution: readEnv('MAP_TILE_ATTRIBUTION') ?? DEFAULT_TILES.attribution,
      muted: !readEnv('MAP_TILE_URL'),
    },
  };
}

/** Base URL of the API gateway, used by the server only. */
export function gatewayUrl(): string {
  return (readEnv('GATEWAY_URL') ?? 'http://localhost:8080').replace(/\/+$/, '');
}
