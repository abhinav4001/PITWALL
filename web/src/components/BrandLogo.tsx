import React from 'react'

export function BrandLogo({
  className = 'h-7 w-auto',
  tone = 'dark',
}: {
  className?: string
  tone?: 'light' | 'dark'
}) {
  const ink =
    tone === 'light'
      ? 'var(--foreground, #090a0b)'
      : 'var(--foreground-on-dark, #ffffff)'
  const accent = 'var(--accent, #02d2e3)'

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 980 256"
      role="img"
      aria-label="PitWall"
      className={className}
    >
      <path
        fill={ink}
        fillRule="evenodd"
        d="M 42 38 L 230 38 L 212 146 C 208 170 190 184 162 184 L 96 184 L 87 218 L 26 218 Z M 84 74 L 76 144 L 152 144 C 168 144 176 136 179 118 L 185 74 Z"
      />
      <path
        fill={accent}
        d="M 102 96 L 158 96 L 154 122 L 98 122 Z M 110 196 L 216 196 L 210 218 L 104 218 Z"
      />
      <g transform="translate(278, 72) skewX(-12)" fill={ink}>
        <path
          fillRule="evenodd"
          d="M 0 0 H 58 C 80 0 92 12 92 34 C 92 56 80 68 58 68 H 24 V 112 H 0 Z M 24 22 V 46 H 54 C 63 46 68 42 68 34 C 68 26 63 22 54 22 Z"
        />
        <path d="M 110 0 H 134 V 112 H 110 Z" />
        <path d="M 150 0 H 232 V 22 H 203 V 112 H 179 V 22 H 150 Z" />
        <path d="M 246 0 H 271 L 288 72 L 306 0 H 328 L 346 72 L 363 0 H 388 L 359 112 H 335 L 317 44 L 299 112 H 275 Z" />
        <path
          fillRule="evenodd"
          d="M 432 0 H 460 L 498 112 H 472 L 464 86 H 428 L 420 112 H 394 Z M 434 64 H 458 L 446 26 Z"
        />
        <path d="M 514 0 H 538 V 90 H 590 V 112 H 514 Z" />
        <path d="M 606 0 H 630 V 90 H 682 V 112 H 606 Z" />
      </g>
    </svg>
  )
}
