import type { Pool } from "pg";

export interface ApiGuardOptions {
  /** Daily call limits per API name */
  limits: Record<string, number>;
  /** PostgreSQL schema (default: "public") */
  schema?: string;
  /** Table name (default: "api_usage") */
  table?: string;
}

export interface CheckResult {
  allowed: boolean;
  usage: number;
  limit: number;
}

export interface UsageRow {
  api_name: string;
  day: string;
  call_count: number;
  error_count: number;
}

export interface ApiGuard {
  /** Create the usage table if it doesn't exist */
  init(): Promise<void>;
  /** Check if an API is under its daily limit */
  check(apiName: string): Promise<CheckResult>;
  /** Increment the daily call counter */
  increment(apiName: string, count?: number): Promise<void>;
  /** Increment the daily error counter */
  incrementErrors(apiName: string, count?: number): Promise<void>;
  /** Get today's call count for an API */
  getUsage(apiName: string): Promise<number>;
  /** Get all API usage rows for today */
  getAllUsage(): Promise<UsageRow[]>;
}

export function createApiGuard(pool: Pool, options: ApiGuardOptions): ApiGuard {
  const schema = options.schema ?? "public";
  const table = options.table ?? "api_usage";
  const fqTable = `"${schema}"."${table}"`;

  function today(): string {
    return new Date().toISOString().slice(0, 10);
  }

  return {
    async init() {
      await pool.query(`CREATE SCHEMA IF NOT EXISTS "${schema}"`);
      await pool.query(`
        CREATE TABLE IF NOT EXISTS ${fqTable} (
          api_name   TEXT NOT NULL,
          day        DATE NOT NULL DEFAULT CURRENT_DATE,
          call_count INTEGER NOT NULL DEFAULT 0,
          error_count INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (api_name, day)
        )
      `);
    },

    async check(apiName: string): Promise<CheckResult> {
      const limit = options.limits[apiName] ?? Infinity;
      const usage = await this.getUsage(apiName);
      return { allowed: usage < limit, usage, limit };
    },

    async increment(apiName: string, count = 1) {
      const day = today();
      await pool.query(
        `INSERT INTO ${fqTable} (api_name, day, call_count)
         VALUES ($1, $2, $3)
         ON CONFLICT (api_name, day)
         DO UPDATE SET call_count = ${fqTable}.call_count + $3`,
        [apiName, day, count]
      );
    },

    async incrementErrors(apiName: string, count = 1) {
      const day = today();
      await pool.query(
        `INSERT INTO ${fqTable} (api_name, day, call_count, error_count)
         VALUES ($1, $2, 0, $3)
         ON CONFLICT (api_name, day)
         DO UPDATE SET error_count = ${fqTable}.error_count + $3`,
        [apiName, day, count]
      );
    },

    async getUsage(apiName: string): Promise<number> {
      const day = today();
      const result = await pool.query(
        `SELECT call_count FROM ${fqTable} WHERE api_name = $1 AND day = $2`,
        [apiName, day]
      );
      return result.rows.length > 0 ? result.rows[0].call_count : 0;
    },

    async getAllUsage(): Promise<UsageRow[]> {
      const day = today();
      const result = await pool.query(
        `SELECT api_name, day::text, call_count, error_count FROM ${fqTable} WHERE day = $1`,
        [day]
      );
      return result.rows;
    },
  };
}
