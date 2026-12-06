import { uuidV7 } from '../../../../../lib/server/auth/crypto';
import {
  demoEditable,
  type DemoLinkScope,
} from '../../../../../lib/server/links/store';

type LinkUtmWrite = {
  actorId: string | null;
  id: string;
  expected: number;
  json: string | null;
  demo?: DemoLinkScope;
};

export async function saveLinkUtm(
  db: D1Database,
  { actorId, id, expected, json, demo }: LinkUtmWrite,
): Promise<boolean> {
  const [updated] = await db.batch([
    db
      .prepare(
        `UPDATE links SET utm_config_json = ?, updated_at = MAX(unixepoch(), updated_at + 1)
         WHERE id = ? AND updated_at = ? AND deleted_at IS NULL
         ${demo ? `AND ${demoEditable}` : ''}`,
      )
      .bind(json, id, expected, ...(demo ? [demo.hostname] : [])),
    db
      .prepare(
        "INSERT INTO audit_events (id, user_id, action, entity_type, entity_id) SELECT ?, ?, 'link.updated', 'link', ? WHERE changes() = 1",
      )
      .bind(uuidV7(), demo ? null : actorId, id),
  ]);
  return Boolean(updated.meta.changes);
}
