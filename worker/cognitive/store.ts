/**
 * Memoria D1 de Inés 2.0: snapshot XState + memoria estructurada por
 * conversación. No guarda texto crudo ni contacto; nombre/teléfono/correo
 * siguen en booking_intakes/pacientes con sus reglas actuales.
 */
import {
  emptyCognitiveMemory, type CognitiveMemory,
} from '../../shared/cognitive/schema';
import type { IntegrationEnv } from '../integrations/types';
import { nowIso } from '../integrations/types';

export interface CognitiveStore {
  load(tenantId: string, conversationId: string): Promise<{
    memory: CognitiveMemory; snapshot: unknown;
  }>;
  save(
    tenantId: string, conversationId: string,
    memory: CognitiveMemory, snapshot: unknown,
    turn: { intent: string; action: string; outcome: string },
  ): Promise<void>;
}

export function createD1CognitiveStore(env: IntegrationEnv): CognitiveStore {
  return {
    async load(tenantId, conversationId) {
      try {
        const row = await env.DB.prepare(
          `SELECT memory_json, snapshot_json FROM cognitive_conversations
            WHERE tenant_id = ? AND conversation_id = ?`,
        ).bind(tenantId, conversationId)
          .first<{ memory_json: string; snapshot_json: string | null }>();
        if (!row) return { memory: emptyCognitiveMemory(), snapshot: null };
        const parsed = JSON.parse(row.memory_json) as CognitiveMemory;
        return {
          memory: { ...emptyCognitiveMemory(), ...parsed },
          snapshot: row.snapshot_json ? JSON.parse(row.snapshot_json) : null,
        };
      } catch {
        // Migración aún no aplicada: memoria vacía, nunca romper Messenger.
        return { memory: emptyCognitiveMemory(), snapshot: null };
      }
    },
    async save(tenantId, conversationId, memory, snapshot, turn) {
      const now = nowIso();
      try {
        await env.DB.batch([
          env.DB.prepare(
            `INSERT INTO cognitive_conversations
               (tenant_id, conversation_id, state, memory_json, snapshot_json, updated_at)
             VALUES (?, ?, ?, ?, ?, ?)
             ON CONFLICT(tenant_id, conversation_id) DO UPDATE SET
               state = excluded.state, memory_json = excluded.memory_json,
               snapshot_json = excluded.snapshot_json,
               updated_at = excluded.updated_at`,
          ).bind(
            tenantId, conversationId, memory.state,
            JSON.stringify(memory),
            snapshot ? JSON.stringify(snapshot) : null, now,
          ),
          env.DB.prepare(
            `INSERT INTO cognitive_turns
               (id, tenant_id, conversation_id, intent, action, outcome, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
          ).bind(
            crypto.randomUUID(), tenantId, conversationId,
            turn.intent, turn.action, turn.outcome, now,
          ),
        ]);
      } catch {
        // Sin migración no se persiste; el turno ya respondió seguro.
      }
    },
  };
}

export function createMemoryCognitiveStore(): CognitiveStore & {
  rows: Map<string, { memory: CognitiveMemory; snapshot: unknown }>;
  turns: { intent: string; action: string; outcome: string }[];
} {
  const rows = new Map<string, { memory: CognitiveMemory; snapshot: unknown }>();
  const turns: { intent: string; action: string; outcome: string }[] = [];
  return {
    rows, turns,
    async load(tenantId, conversationId) {
      const row = rows.get(`${tenantId}:${conversationId}`);
      return row
        ? { memory: structuredClone(row.memory), snapshot: row.snapshot }
        : { memory: emptyCognitiveMemory(), snapshot: null };
    },
    async save(tenantId, conversationId, memory, snapshot, turn) {
      rows.set(`${tenantId}:${conversationId}`, {
        memory: structuredClone(memory), snapshot,
      });
      turns.push(turn);
    },
  };
}
