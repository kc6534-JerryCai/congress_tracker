import { useId } from "react";

/**
 * Default avatar: a flat-style head-and-shoulders figure. Each user gets a stable mix of
 * background, skin tone, hairstyle, hair color and shirt color, picked from a hash of their
 * uid, so the same person always looks the same and different people usually differ.
 */
const BACKGROUNDS = ["#a9c7ee", "#f4c9a8", "#b9dfc8", "#d6c6ef", "#f3d58f", "#f2b8c6", "#a8dbe3", "#cfd6de"];
const SKIN = ["#f6d7c3", "#eec1a0", "#d9a07a", "#b97b55", "#8d5a3b"];
const SKIN_SHADE = ["#e8c0a8", "#dba985", "#c48a64", "#a26a47", "#774a30"];
const HAIR = ["#4a2f1f", "#22201f", "#7a4a26", "#c58f45", "#8d8d8d", "#a2412c"];
const SHIRT = ["#2c5d9e", "#3d7a5a", "#7b4a9e", "#b2543a", "#2f3a4a", "#c0892b", "#3f7f8c"];
const STYLES = ["short", "side", "long", "bun", "buzz", "curly"];

function hash(text) {
  let h = 2166136261;
  for (const ch of text) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return h;
}

export function avatarTraits(seed) {
  // Hash each trait separately so they vary independently of one another.
  const pick = (trait, length) => hash(`${seed || "anonymous"}:${trait}`) % length;
  const skin = pick("skin", SKIN.length);
  return {
    bg: BACKGROUNDS[pick("bg", BACKGROUNDS.length)],
    skin: SKIN[skin],
    skinShade: SKIN_SHADE[skin],
    hair: HAIR[pick("hair", HAIR.length)],
    shirt: SHIRT[pick("shirt", SHIRT.length)],
    style: STYLES[pick("style", STYLES.length)],
  };
}

function Hair({ style, color }) {
  switch (style) {
    case "side":
      return <path fill={color} d="M20.5 28c-1.2-11 5-16.5 12-16.5 7.6 0 12.6 5.2 11 16.5-1.4-4.8-4.4-8.3-9.8-9.4-1.8 2.8-7.2 5-13.2 9.4z" />;
    case "long":
      return <path fill={color} d="M32 11.5c-8.5 0-13.5 6-13 15l.6 19.5h6.4V30c3.4-1.6 6-4.7 7-8.4 1.5 3.7 5 6.9 9 8.4v16h6l.5-19.5c.5-9-6-15-16.5-15z" />;
    case "bun":
      return (
        <g fill={color}>
          <circle cx="32" cy="10" r="5.5" />
          <path d="M20.5 27.5c-.8-10 4.8-15.5 11.5-15.5s12.3 5.5 11.5 15.5c-2-5.3-6.3-8.3-11.5-8.3s-9.5 3-11.5 8.3z" />
        </g>
      );
    case "buzz":
      return <path fill={color} opacity="0.85" d="M21 25.5c0-8.4 5-12.5 11-12.5s11 4.1 11 12.5c-2.6-3.8-6.6-5.6-11-5.6s-8.4 1.8-11 5.6z" />;
    case "curly":
      return (
        <g fill={color}>
          {[[22, 22], [25.5, 16.5], [31, 14], [36.5, 15.5], [41, 20], [42.5, 25.5], [21.5, 26.5]].map(([x, y]) => (
            <circle key={`${x}-${y}`} cx={x} cy={y} r="4.6" />
          ))}
        </g>
      );
    default: // short
      return <path fill={color} d="M20.6 27c-1-10.5 4.6-15.5 11.4-15.5S44.4 16.5 43.4 27c-1.8-4.6-5.8-7.7-11.4-7.7S22.4 22.4 20.6 27z" />;
  }
}

export default function Avatar({ seed, size = 40 }) {
  const t = avatarTraits(seed);
  const clip = `avatar-${useId().replace(/:/g, "")}`;
  return (
    <svg className="avatar-figure" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <clipPath id={clip}><circle cx="32" cy="32" r="32" /></clipPath>
      <circle cx="32" cy="32" r="32" fill={t.bg} />
      {/* Scaled up around the face so the shoulders run off the bottom of the circle. */}
      <g clipPath={`url(#${clip})`}><g transform="translate(-6.4 -1.5) scale(1.2)">
      {/* Long hair falls behind the head and shoulders. */}
      {t.style === "long" && <Hair style="long" color={t.hair} />}
      <path fill={t.shirt} d="M8 64c1.5-11.5 10.5-18.5 24-18.5S54.5 52.5 56 64z" />
      <path fill={t.skinShade} d="M27.5 36h9v11l-4.5 4.5-4.5-4.5z" />
      <path fill="#fff" opacity="0.18" d="M27 45.5 32 53l5-7.5 2.5 1L32 58l-7.5-11.5z" />
      <circle cx="20.6" cy="29.5" r="2.4" fill={t.skinShade} />
      <circle cx="43.4" cy="29.5" r="2.4" fill={t.skinShade} />
      <ellipse cx="32" cy="28" rx="11.4" ry="12.8" fill={t.skin} />
      <path stroke="#3b2b22" strokeWidth="1.4" strokeLinecap="round" d="M26.5 29.5h3M34.5 29.5h3" />
      <path stroke={t.skinShade} strokeWidth="1.4" strokeLinecap="round" fill="none" d="M29.5 35.2q2.5 1.4 5 0" />
      {t.style !== "long" && <Hair style={t.style} color={t.hair} />}
      {t.style === "long" && <path fill={t.hair} d="M20.6 27c-1-10.5 4.6-15.5 11.4-15.5S44.4 16.5 43.4 27c-1.8-4.6-5.8-7.7-11.4-7.7S22.4 22.4 20.6 27z" />}
      </g></g>
    </svg>
  );
}
