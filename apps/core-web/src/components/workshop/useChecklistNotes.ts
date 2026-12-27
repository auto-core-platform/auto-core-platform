import { useEffect, useState } from "react";

type Item = { id: string; notes: string | null };

/** A note typed here that the server does not have yet. */
type LocalNote = {
  text: string;
  /** The server note the typing started from. */
  base: string;
  /** Text of the open save. The page may show it as the server note already, but the save can still fail. */
  sent?: string;
};

function without<T>(record: Record<string, T>, id: string): Record<string, T> {
  return Object.fromEntries(Object.entries(record).filter(([key]) => key !== id));
}

/** The note someone else wrote since the typing started. */
function foreignNote(local: LocalNote | undefined, server: string): string | undefined {
  if (!local || [local.base, local.text, local.sent].includes(server)) return undefined;
  return server;
}

/**
 * Typed notes win over the server only until they are saved; after that the field follows the server again, or
 * leaving it would write the own old text over a newer one.
 */
export function useChecklistNotes(
  save: (itemId: string, notes: string) => Promise<boolean>,
  onUnsavedChange?: (unsaved: boolean) => void,
) {
  const [localNotes, setLocalNotes] = useState<Record<string, LocalNote>>({});
  const unsaved = Object.keys(localNotes).length > 0;
  useEffect(() => onUnsavedChange?.(unsaved), [unsaved, onUnsavedChange]);
  /** Notes of someone else that an own save replaced: they stay visible until the next edit. */
  const [replaced, setReplaced] = useState<Record<string, string>>({});

  const send = async (id: string, text: string) => {
    setLocalNotes((current) => ({ ...current, [id]: { ...current[id], text, sent: text } }));
    const saved = await save(id, text);
    setLocalNotes((current) => {
      const local = current[id];
      if (!local) return current;
      const isLatest = local.sent === text;
      if (saved && isLatest && local.text === text) return without(current, id);
      return {
        ...current,
        [id]: { ...local, base: saved ? text : local.base, sent: isLatest ? undefined : local.sent },
      };
    });
  };

  return (item: Item) => {
    const { id } = item;
    const server = item.notes ?? "";
    const local = localNotes[id];
    const foreign = foreignNote(local, server);
    return {
      value: local?.text ?? server,
      /** What to show next to the field; empty when someone else removed the note. */
      changedTo: foreign ?? replaced[id],
      onChange: (text: string) => {
        setReplaced((current) => without(current, id));
        setLocalNotes((current) =>
          text === server && text !== current[id]?.sent
            ? without(current, id)
            : { ...current, [id]: { ...(current[id] ?? { base: server }), text } },
        );
      },
      onBlur: () => {
        if (!local || (local.text === server && local.sent === server)) return;
        if (local.text === server) {
          setLocalNotes((current) => without(current, id));
          return;
        }
        if (foreign !== undefined) setReplaced((current) => ({ ...current, [id]: foreign }));
        void send(id, local.text);
      },
    };
  };
}
