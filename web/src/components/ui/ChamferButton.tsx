import React from 'react'

export interface ChamferButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'solid' | 'hollow'
  size?: 'sm' | 'md' | 'lg'
  showArrow?: boolean
}

const SIZE_CLASSES: Record<NonNullable<ChamferButtonProps['size']>, string> = {
  sm: 'h-8 px-3.5 text-[11px] gap-2',
  md: 'h-10 px-5 text-xs gap-2.5',
  lg: 'h-12 px-6 text-xs gap-3',
}

export function ChamferButton({
  variant = 'solid',
  size = 'md',
  showArrow = true,
  disabled,
  className = '',
  children,
  ...rest
}: ChamferButtonProps) {
  const baseBg =
    variant === 'solid'
      ? 'bg-[#0e0f14] text-[#02d2e3]'
      : 'bg-transparent text-[#02d2e3]'

  return (
    <button
      disabled={disabled}
      className={`pw-chamfer-btn group font-sans font-medium uppercase tracking-[0.12em] cursor-pointer select-none focus:outline-none disabled:opacity-45 disabled:pointer-events-none ${baseBg} ${SIZE_CLASSES[size]} ${className}`}
      {...rest}
    >
      {/* Chamfered 1px cyan border SVG */}
      <svg
        viewBox="0 0 100 40"
        preserveAspectRatio="none"
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 w-full h-full z-10"
      >
        <polygon
          points="0.5,0.5 99.5,0.5 99.5,29.5 89.5,39.5 0.5,39.5"
          fill="none"
          stroke="var(--accent)"
          strokeWidth="1"
          vectorEffect="non-scaling-stroke"
        />
      </svg>

      <span className="relative z-10 inline-flex items-center gap-2 transition-colors duration-200 group-hover:text-[#090a0b] group-focus-visible:text-[#090a0b]">
        <span>{children}</span>
        {showArrow && (
          <svg
            viewBox="0 0 16 16"
            className="w-3.5 h-3.5 transition-transform duration-200 group-hover:translate-x-0.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            aria-hidden="true"
          >
            <path d="M2 8h11M9 4l4 4-4 4" strokeLinecap="square" />
          </svg>
        )}
      </span>
    </button>
  )
}
