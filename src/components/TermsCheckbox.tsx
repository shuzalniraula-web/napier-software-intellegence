/**
 * Terms acceptance checkbox — shown at every connect moment (landing
 * GitHub connect, team connect, native Claude/Cursor connect) so consent
 * is explicit, informed, and recorded server-side (see /api/terms/accept).
 */
export function TermsCheckbox({
  id,
  checked,
  onChange,
}: {
  id: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label htmlFor={id} className="flex cursor-pointer items-start gap-2.5 text-left">
      <input
        id={id}
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="accent-primary mt-0.5 size-4 shrink-0 cursor-pointer"
      />
      <span className="text-muted-foreground text-[12px] leading-relaxed">
        I agree to the{" "}
        <a
          href="/terms"
          target="_blank"
          rel="noreferrer"
          onClick={(event) => event.stopPropagation()}
          className="text-primary font-medium hover:underline"
        >
          Terms of Service
        </a>{" "}
        and{" "}
        <a
          href="/privacy"
          target="_blank"
          rel="noreferrer"
          onClick={(event) => event.stopPropagation()}
          className="text-primary font-medium hover:underline"
        >
          Privacy Policy
        </a>
        .
      </span>
    </label>
  );
}
