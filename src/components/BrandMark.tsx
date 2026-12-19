interface BrandMarkProps {
  variant: 'symbol' | 'horizontal';
  class?: string;
}

const ASSETS = {
  symbol: { file: 'symbol', width: 128, height: 128 },
  horizontal: { file: 'logo-horizontal', width: 570, height: 150 },
} as const;

export function BrandMark({ variant, class: className }: BrandMarkProps) {
  const { file, width, height } = ASSETS[variant];

  return (
    <picture class={className}>
      <source
        srcset={`/branding/${file}-dark.svg`}
        media="(prefers-color-scheme: dark)"
      />
      <img
        src={`/branding/${file}-light.svg`}
        alt="Custodarium by Attalos"
        width={width}
        height={height}
      />
    </picture>
  );
}
