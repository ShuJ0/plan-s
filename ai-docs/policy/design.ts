/**
 * DESIGN.md sections 3-7 as numbers. The prose table stays the rationale; these
 * are the values a checker can hold.
 */

/** Body text is 11-15 or 17/20px; 16 and 18 are not on the scale. */
export const BANNED_TEXT_SIZES_PX = [16, 18] as const;

/** 415/500/600 only. No 700. */
export const ALLOWED_FONT_WEIGHTS = [415, 500, 600] as const;
export const BANNED_WEIGHT_CLASSES = ["font-bold", "font-black", "font-extrabold", "font-semibold"] as const;

/** Radius steps. An arbitrary pixel radius is an in-between value. */
export const RADIUS_STEPS_PX = [0, 6, 8, 12, 14, 18, 22] as const;

/** Tailwind palette classes a skin cannot restyle. */
export const BANNED_PALETTE_CLASSES =
  /\b(?:text|bg|border|ring|fill|stroke|from|via|to|divide|outline|decoration|shadow)-(?:gray|slate|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|white|black)(?:-\d{2,3})?\b/;

export const RAW_COLOR = /#[0-9a-fA-F]{3,8}\b|\brgba?\(/;

export const ARBITRARY_RADIUS = /rounded-\[([^\]]*)\]/;
export const ARBITRARY_SPACING = /\b(?:p|px|py|pt|pb|pl|pr|m|mx|my|mt|mb|ml|mr|gap|space-[xy])-\[(\d+)px\]/;
