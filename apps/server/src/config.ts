/** Server bind host: loopback only, never all interfaces (H1). */
export const HOST = "127.0.0.1";

/** Parse PORT strictly (L5): an integer 1-65535, default 8787. */
export const parsePort = (raw: string | undefined): number => {
  if (raw === undefined || raw.trim() === "") return 8787;
  const value = raw.trim();
  if (!/^\d+$/.test(value)) {
    throw new Error(
      `Invalid PORT ${JSON.stringify(raw)}: expected an integer between 1 and 65535.`,
    );
  }
  const port = Number(value);
  if (port < 1 || port > 65535) {
    throw new Error(
      `Invalid PORT ${JSON.stringify(raw)}: expected an integer between 1 and 65535.`,
    );
  }
  return port;
};
