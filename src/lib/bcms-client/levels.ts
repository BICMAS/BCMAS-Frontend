/** BCMS's seven levels of responsibility, by number. 0 means no capability yet. */
export const LEVEL_NAMES = ["None", "Follow", "Assist", "Apply", "Enable", "Ensure, advise", "Initiate, influence", "Set strategy"];
export const levelText = (level: number | null | undefined) => (typeof level === "number" ? `${level} · ${LEVEL_NAMES[level] ?? "Level"}` : "—");
