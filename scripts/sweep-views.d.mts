export const PAGE_VIEWS: Record<string, string[]>;
export const PANEL_VIEWS: Record<string, string[]>;
export const PAGES: string[];
export const VIEWS: string[];
export function walkCheck(walk: { pages: Iterable<string>; views: Iterable<string>; missed: Iterable<string> }): { lost: string[]; unlisted: string[]; line: string };
