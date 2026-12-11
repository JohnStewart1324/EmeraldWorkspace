import { ChevronDown, ChevronUp } from "lucide-react";
import { useRef, type InputHTMLAttributes, type KeyboardEvent } from "react";
import { clampStep, type Stepper } from "../lib/numberSteps";

type NumberInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & {
  /** Classes for the wrapper (put outer margins here, not on the input). */
  wrapperClassName?: string;
  /**
   * How far the arrows (and the Up/Down keys) move the value, e.g. dollarStepper or
   * unitStepper. Without one, the input's own `step` is used.
   */
  stepper?: Stepper;
};

const numberOrUndefined = (value: unknown) => {
  const n = typeof value === "number" ? value : typeof value === "string" && value !== "" ? Number(value) : NaN;
  return Number.isFinite(n) ? n : undefined;
};

/**
 * A number box with Emerald's own up/down arrows instead of the browser's.
 *
 * The browser's spin arrows repeat while held, and if the release is missed (the page
 * re-lays out under the pointer as results recalculate, a touch long-press, the pointer
 * let go outside the window) they keep stepping on their own until they reach the
 * minimum or maximum. These arrows move exactly one step per click.
 */
export function NumberInput({ wrapperClassName, className, disabled, stepper, ...props }: NumberInputProps) {
  const ref = useRef<HTMLInputElement>(null);
  const min = numberOrUndefined(props.min);
  const max = numberOrUndefined(props.max);

  function setValue(input: HTMLInputElement, next: number) {
    // Use the native setter so React's onChange sees the change, then announce it.
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, String(next));
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }

  function step(direction: 1 | -1) {
    const input = ref.current;
    if (!input || input.disabled || input.readOnly) return;
    if (stepper) {
      const current = input.value === "" ? (min ?? 0) : Number(input.value);
      if (!Number.isFinite(current)) return;
      const next = clampStep(stepper(current, direction), min, max);
      if (next !== current) setValue(input, next);
      return;
    }
    try {
      if (direction > 0) input.stepUp();
      else input.stepDown();
    } catch {
      return; // A value that isn't a number yet: leave it for the person to fix.
    }
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (stepper && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      event.preventDefault();
      step(event.key === "ArrowUp" ? 1 : -1);
    }
    props.onKeyDown?.(event);
  }

  const label = typeof props["aria-label"] === "string" ? ` ${props["aria-label"]}` : "";
  return (
    <span className={`number-input ${wrapperClassName ?? ""}`}>
      <input
        ref={ref}
        type="number"
        disabled={disabled}
        className={className}
        {...props}
        // With a stepper, any typed value is valid; the arrows decide the step size.
        step={stepper ? "any" : props.step}
        onKeyDown={onKeyDown}
      />
      <span className="number-input-steps">
        <button type="button" tabIndex={-1} aria-label={`Increase${label}`} disabled={disabled}
          onMouseDown={(event) => event.preventDefault()} onClick={() => step(1)}>
          <ChevronUp size={13} aria-hidden="true" />
        </button>
        <button type="button" tabIndex={-1} aria-label={`Decrease${label}`} disabled={disabled}
          onMouseDown={(event) => event.preventDefault()} onClick={() => step(-1)}>
          <ChevronDown size={13} aria-hidden="true" />
        </button>
      </span>
    </span>
  );
}
