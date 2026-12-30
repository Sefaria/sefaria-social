// The limits of one session recording, shared by the server (which enforces them) and the recorder (which stops before them).

/** All media of one recording at most (about two hours at the recorder's bitrate). */
export const MAX_MEDIA_BYTES = 700 * 1024 * 1024;
/** One recording runs two hours at most. */
export const MAX_DURATION_MS = 2 * 60 * 60 * 1000;
