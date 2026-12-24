export const PAGE_VIEWS: Record<string, string[]>;
export const PANEL_VIEWS: Record<string, string[]>;
export const PAGES: string[];
export const VIEWS: string[];
export function walkCheck(walk: { pages: Iterable<string>; views: Iterable<string>; missed: Iterable<string> }): { lost: string[]; unlisted: string[]; line: string };
export const NOT_SWEPT: { name: string; why: string }[];
export function notSweptLine(): string;
export const SIZES: { w: number; h: number }[];
export function sizesFor(args: string[]): { w: number; h: number }[];
