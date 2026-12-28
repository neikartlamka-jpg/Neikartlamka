"use client";

/**
 * Internal notes on any object (order, seller, customer, product, ticket…). Only staff see them; each note keeps
 * who wrote it and when. Newest first.
 *
 *   <Notes entityType="seller" entityId={s.id} />
 *   <Notes entityType="order" entityId={o.id} initial={notesFromServer} />   // skip the first fetch
 */
import { ta } from "@toumun/i18n/admin";
import { useEffect, useId, useState } from "react";
import { Button } from "@toumun/ui-web";
import { clientApi, errorMessage } from "@/lib/client-api";
import { core, itemsOf, type AdminNote, type NoteEntity } from "@/lib/admin-core";
import { ago, dateTime } from "@/lib/format";
import { Monogram } from "./ui";
import { toast } from "./toast";

export function Notes({
  entityType,
  entityId,
  initial,
}: {
  entityType: NoteEntity;
  entityId: string;
  initial?: AdminNote[];
}) {
  const id = useId();
  const [notes, setNotes] = useState<AdminNote[] | null>(initial ?? null);
  const [failed, setFailed] = useState(false);
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    try {
      setNotes(itemsOf(await core(clientApi).notes.list({ entityType, entityId })));
      setFailed(false);
    } catch {
      setFailed(true);
      setNotes((n) => n ?? []);
    }
  };

  useEffect(() => {
    if (initial) return;
    let live = true;
    core(clientApi)
      .notes.list({ entityType, entityId })
      .then((r) => live && setNotes(itemsOf(r)))
      .catch(() => {
        if (!live) return;
        setFailed(true);
        setNotes([]);
      });
    return () => {
      live = false;
    };
  }, [entityType, entityId, initial]);

  return (
    <div>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const text = body.trim();
          if (text.length < 2) return setError(ta("admin.notes.tooShort"));
          setBusy(true);
          setError(null);
          try {
            await core(clientApi).notes.add({ entityType, entityId, body: text });
            setBody("");
            toast(ta("admin.notes.added"));
            await load();
          } catch (err) {
            setError(errorMessage(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        <label htmlFor={`${id}-n`} className="text-body-sm font-medium text-ink">
          {ta("admin.notes.label")}
        </label>
        <textarea
          id={`${id}-n`}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          rows={3}
          maxLength={2000}
          placeholder={ta("admin.notes.placeholder")}
          aria-describedby={`${id}-h`}
          className="mt-1.5 w-full rounded-sm border border-control bg-surface px-3 py-2 text-body placeholder:text-ink-3 hover:border-ink"
        />
        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
          <p id={`${id}-h`} className="text-caption text-ink-3">
            {ta("admin.notes.hint")}
          </p>
          <Button type="submit" variant="secondary" size="sm" loading={busy}>
            {ta("admin.notes.add")}
          </Button>
        </div>
        {error ? (
          <p role="alert" className="mt-2 text-body-sm text-danger">
            {error}
          </p>
        ) : null}
      </form>
      <div className="mt-4" aria-live="polite" aria-busy={notes === null}>
        {notes === null ? (
          <div className="flex flex-col gap-2">
            <div className="skeleton h-4 w-2/3 rounded-xs" />
            <div className="skeleton h-4 w-1/2 rounded-xs" />
          </div>
        ) : failed ? (
          <p className="text-body-sm text-ink-3">{ta("admin.notes.failed")}</p>
        ) : notes.length === 0 ? (
          <p className="text-body-sm text-ink-3">{ta("admin.notes.empty")}</p>
        ) : (
          <ul className="flex flex-col gap-4">
            {notes.map((n) => (
              <li key={n.id} className="flex gap-3">
                <Monogram name={n.authorName ?? "?"} className="size-7 text-micro" />
                <div className="min-w-0 flex-1">
                  <p className="text-caption text-ink-3">
                    <span className="font-medium text-ink">
                      {n.authorName ?? ta("admin.history.someone")}
                    </span>
                    {" · "}
                    <time dateTime={n.createdAt} title={dateTime(n.createdAt)}>
                      {ago(n.createdAt)}
                    </time>
                  </p>
                  <p className="mt-0.5 text-body-sm break-words whitespace-pre-line text-ink">
                    {n.body}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
