interface CheckBoxProps {
  readonly action: string;
  readonly label: string;
  readonly isChecked: boolean;
  readonly onToggle: () => void;
}

export function CheckBox({ action, label, isChecked, onToggle }: CheckBoxProps) {
  return (
    <label className="check">
      <input
        type="checkbox"
        data-action={action}
        aria-label={label}
        checked={isChecked}
        onChange={onToggle}
      />
    </label>
  );
}
