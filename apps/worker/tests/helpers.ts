import { env } from 'cloudflare:test';
import { createApp } from '../src/app.js';

/**
 * A minimal supertest-style client over the Hono app, so the ported tests read the same
 * as the Postgres suite: `await api.get(url)`, `await api.put(url).send(body)`.
 */
const app = createApp();

export interface TestResponse {
  status: number;
  headers: Record<string, string>;
  text: string;
  bytes: Uint8Array;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any;
}

class TestRequest implements PromiseLike<TestResponse> {
  private payload: unknown;
  constructor(
    private readonly method: string,
    private readonly path: string,
  ) {}

  send(payload: unknown): this {
    this.payload = payload;
    return this;
  }

  private async run(): Promise<TestResponse> {
    const init: RequestInit = { method: this.method };
    if (this.payload !== undefined) {
      init.body = JSON.stringify(this.payload);
      init.headers = { 'Content-Type': 'application/json' };
    }
    const response = await app.request(this.path, init, env);
    const bytes = new Uint8Array(await response.arrayBuffer());
    const text = new TextDecoder('utf-8', { ignoreBOM: true, fatal: false }).decode(bytes);
    const headers: Record<string, string> = {};
    response.headers.forEach((value, key) => (headers[key] = value));
    let body: unknown = {};
    if (headers['content-type']?.includes('application/json')) body = JSON.parse(text);
    return { status: response.status, headers, text, bytes, body };
  }

  then<A = TestResponse, B = never>(
    onfulfilled?: ((value: TestResponse) => A | PromiseLike<A>) | null,
    onrejected?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ): PromiseLike<A | B> {
    return this.run().then(onfulfilled, onrejected);
  }
}

export const api = {
  get: (path: string) => new TestRequest('GET', path),
  post: (path: string) => new TestRequest('POST', path),
  put: (path: string) => new TestRequest('PUT', path),
  patch: (path: string) => new TestRequest('PATCH', path),
  delete: (path: string) => new TestRequest('DELETE', path),
};

/** Direct SQL, for asserting on stored rows and for bypassing the API on purpose. */
export const db = () => env.DB;

export async function countRows(table: string, where = '1 = 1'): Promise<number> {
  const row = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).first<{ n: number }>();
  return row?.n ?? 0;
}

export interface Fixture {
  clinicId: number;
  otherClinicId: number;
  examinationId: number;
  consultationId: number;
  otherExaminationId: number;
  otherConsultationId: number;
}

/**
 * The specification's scenario: Rodayna with examination 300 and consultation 200, and
 * ElSafwa with 350 / 250, all open-ended from 2026-01-01. Services are per clinic. Fees
 * are integer piastres.
 */
export async function seedFixture(): Promise<Fixture> {
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO clinics (id, name) VALUES (1, 'Rodayna'), (2, 'ElSafwa')`),
    env.DB.prepare(
      `INSERT INTO services (id, clinic_id, code, name_en, name_ar, sort_order) VALUES
         (1, 1, 'EXAMINATION',  'Examination',  'كشف',     1),
         (2, 1, 'CONSULTATION', 'Consultation', 'استشارة', 2),
         (3, 2, 'EXAMINATION',  'Examination',  'كشف',     1),
         (4, 2, 'CONSULTATION', 'Consultation', 'استشارة', 2)`,
    ),
    env.DB.prepare(
      `INSERT INTO clinic_prices (clinic_id, service_id, fee, effective_from) VALUES
         (1, 1, 30000, '2026-01-01'),
         (1, 2, 20000, '2026-01-01'),
         (2, 3, 35000, '2026-01-01'),
         (2, 4, 25000, '2026-01-01')`,
    ),
  ]);
  return {
    clinicId: 1,
    otherClinicId: 2,
    examinationId: 1,
    consultationId: 2,
    otherExaminationId: 3,
    otherConsultationId: 4,
  };
}

export function saveDay(
  fixture: Fixture,
  date: string,
  examinations: number,
  consultations: number,
  extra: Record<string, unknown> = {},
) {
  return api.put('/api/daily').send({
    clinicId: fixture.clinicId,
    date,
    lines: [
      { serviceId: fixture.examinationId, quantity: examinations },
      { serviceId: fixture.consultationId, quantity: consultations },
    ],
    ...extra,
  });
}
