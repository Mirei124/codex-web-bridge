import { useEffect, useRef, useState } from "react";
import { errorMessage } from "../client";

/** Hold the native browser cover for the lifetime of a menu, including asynchronous opening. */
export function usePresentationMenu({
  preparePresentation,
  active = true,
  failureMessage,
}: {
  preparePresentation?: () => Promise<() => void>;
  active?: boolean;
  failureMessage: string;
}) {
  const release = useRef<() => void>(undefined);
  const generation = useRef(0);
  const [open, setOpen] = useState(false);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string>();
  const close = () => {
    generation.current++;
    setOpen(false);
    setOpening(false);
  };
  useEffect(() => {
    if (!active) close();
  }, [active]);
  useEffect(
    () => () => {
      generation.current++;
      release.current?.();
      release.current = undefined;
    },
    [],
  );
  useEffect(() => {
    if (open || opening) return;
    release.current?.();
    release.current = undefined;
  }, [open, opening]);
  const changeOpen = async (next: boolean) => {
    if (!next) {
      close();
      return;
    }
    if (!active || open || opening) return;
    setError(undefined);
    const ticket = ++generation.current;
    setOpening(true);
    try {
      const restore = await preparePresentation?.();
      if (ticket !== generation.current) {
        restore?.();
        return;
      }
      release.current = restore;
      setOpen(true);
    } catch (failure) {
      if (ticket === generation.current) setError(errorMessage(failure, failureMessage));
    } finally {
      if (ticket === generation.current) setOpening(false);
    }
  };
  return { open, opening, error, close, changeOpen };
}
