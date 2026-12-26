import { SUBJECT_COLORS, SUBJECT_COLOR_INFO } from "@halolesson/shared";

export interface Swatch {
  value: string;
  hex: string;
}

// The preset colors, as swatches; a subject's value is the preset name, a folder's the hex.
export const subjectSwatches: Swatch[] = SUBJECT_COLORS.map((name) => ({ value: name, hex: SUBJECT_COLOR_INFO[name][0] }));
export const folderSwatches: Swatch[] = SUBJECT_COLORS.map((name) => ({ value: SUBJECT_COLOR_INFO[name][0], hex: SUBJECT_COLOR_INFO[name][0] }));

interface Props {
  options: Swatch[];
  value: string;
  onChange: (value: string) => void;
  name: string;
}

export default function ColorSwatches({ options, value, onChange, name }: Props) {
  return (
    <div className="flex flex-wrap gap-3" role="radiogroup" aria-label="Color">
      {options.map((option) => (
        <label key={option.value} className={`color-option relative ${value.toLowerCase() === option.value ? "color-option-selected" : ""}`} style={{ background: option.hex }} title={option.value}>
          <input type="radio" name={name} value={option.value} checked={value.toLowerCase() === option.value} onChange={() => onChange(option.value)} className="absolute inset-0 z-10 m-0 size-full cursor-pointer opacity-0" />
          <span className="sr-only">{option.value}</span>
        </label>
      ))}
    </div>
  );
}
