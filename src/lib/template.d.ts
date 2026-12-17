import type { Theme } from './types'

/** Read the first Office theme and supported decorations from the selected file. */
export function loadTemplate(file: File): Promise<Theme>
