import type Anthropic from '@anthropic-ai/sdk';
import type { AgentId, Route } from './types';

/** Precios en dólares por millón de tokens, publicados por Anthropic. */
export const MODELS = [
  { id: 'claude-haiku-5-5', name: 'Haiku 5.5', hint: 'El más barato y rápido', in: 0.1, out: 0.5, cache: 0.01 },
  { id: 'claude-sonnet-5-6', name: 'Sonnet 5.6', hint: 'Más cuidadoso, 20 veces el precio de Haiku', in: 2, out: 10, cache: 0.1 },
  { id: 'claude-opus-5-6', name: 'Opus 5.6', hint: 'El más capaz, el doble que Sonnet', in: 4, out: 20, cache: 0.2 },
] as const;
export const modelName = (id: string) => MODELS.find((m) => m.id === id)?.name ?? id;

type Usage = Pick<Anthropic.Beta.Messages.BetaUsage, 'input_tokens' | 'output_tokens'> &
  Partial<Pick<Anthropic.Beta.Messages.BetaUsage, 'cache_creation_input_tokens' | 'cache_read_input_tokens' | 'server_tool_use'>>;

/** Coste aproximado en dólares. */
export function costOf(model: string, u: Usage): number {
  const m = MODELS.find((x) => x.id === model) ?? MODELS[MODELS.length - 1]!;
  const write = u.cache_creation_input_tokens ?? 0;
  const read = u.cache_read_input_tokens ?? 0;
  // Haiku cuesta cinco veces más cuando la conversación pasa de 100.000 tokens.
  const long = m.id === 'claude-haiku-5-5' && u.input_tokens + write + read > 100_000 ? 5 : 1;
  return (
    (long * (u.input_tokens * m.in + write * m.in * 1.25 + read * m.cache + u.output_tokens * m.out)) / 1e6 +
    (u.server_tool_use?.web_search_requests ?? 0) * 0.01
  );
}

/* ---------- Elegir lo más barato que sirva ---------- */

export const DIFFICULTIES = ['sencilla', 'consulta', 'compleja'] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];

export const ROUTES: Record<Difficulty, Route> = {
  sencilla: { model: 'claude-haiku-5-5', effort: 'low' },
  consulta: { model: 'claude-haiku-5-5', effort: 'medium' },
  compleja: { model: 'claude-sonnet-5-6', effort: 'medium' },
};

/** El escalón siguiente, para repetir una respuesta que no ha convencido. */
export function better(model: string): Route | undefined {
  const next = MODELS[MODELS.findIndex((m) => m.id === model) + 1];
  return next && { model: next.id, effort: 'medium' };
}

const SORTER = `Clasificas los mensajes que llegan a una app de viajes para que los atienda el modelo más barato que los resuelva bien. No contestes al mensaje: solo clasifícalo.

sencilla: saludos, agradecimientos y comentarios sobre la respuesta anterior; traducir o dar frases útiles; conversiones; explicar algo que no cambia con el tiempo; consultar un dato del viaje; apuntar un gasto; añadir algo concreto al plan o a la maleta.
consulta: necesita información actual o comparar unas pocas opciones, como precios, vuelos, hoteles, zonas, horarios, restaurantes, transporte o qué ver; también leer una reserva adjunta y guardarla.
compleja: combina muchas condiciones a la vez o equivocarse sale caro, como un itinerario de varios días, una ruta por varias ciudades, revisar o rehacer un plan o un presupuesto entero, o visados, requisitos de entrada, vacunas, salud y seguridad.

Un "sí" o un "adelante" vale lo que valga la propuesta que acepta. Si dudas entre dos, elige la más barata (sencilla, después consulta).`;

/**
 * Pregunta a Haiku cómo de difícil es el mensaje. Cuesta alrededor de una centésima de céntimo.
 * Si falla, se atiende como una consulta normal.
 */
export async function sortQuestion(
  client: Anthropic,
  q: { agent: AgentId; text: string; previous?: string; files: number },
  signal: AbortSignal,
): Promise<{ level: Difficulty; cost: number }> {
  try {
    const r = await client.messages.create(
      {
        model: 'claude-haiku-5-5',
        max_tokens: 200,
        thinking: { type: 'disabled' },
        system: SORTER,
        messages: [
          {
            role: 'user',
            content: [
              `<asistente>${q.agent}</asistente>`,
              q.previous && `<respuesta_anterior>${q.previous.slice(-800)}</respuesta_anterior>`,
              q.files > 0 && `<adjuntos>${q.files}</adjuntos>`,
              `<mensaje>${q.text.slice(0, 3000)}</mensaje>`,
            ]
              .filter(Boolean)
              .join('\n'),
          },
        ],
        output_config: {
          effort: 'low',
          format: {
            type: 'json_schema',
            schema: { type: 'object', properties: { nivel: { type: 'string', enum: [...DIFFICULTIES] } }, required: ['nivel'], additionalProperties: false },
          },
        },
      },
      { signal, timeout: 8000, maxRetries: 0 },
    );
    const cost = costOf(r.model, r.usage);
    const text = r.content.find((b) => b.type === 'text')?.text ?? '';
    const level = r.stop_reason === 'end_turn' ? (JSON.parse(text) as { nivel?: Difficulty }).nivel : undefined;
    return { level: level && DIFFICULTIES.includes(level) ? level : 'consulta', cost };
  } catch (e) {
    if (signal.aborted) throw e;
    return { level: 'consulta', cost: 0 };
  }
}
