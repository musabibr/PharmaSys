import * as React from 'react';
import i18n from '@/i18n';
import { cn } from '@/lib/utils';
import { countsAs, numberProblem, numberValue, overMax, shownOnEntering, typedNumber } from './number-typing';

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {}

/**
 * Going into a box for digits (a number, a date) selects what is in it, so that
 * typing replaces it. The next click puts the caret where it is wanted.
 */
const TextInput = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, onFocus, onMouseDown, onClick, onInput, ...props }, ref) => {
    const selects = props.inputMode === 'numeric' || props.inputMode === 'decimal';
    const justEntered = React.useRef(false);
    return (
      <input
        {...props}
        ref={ref}
        className={cn(
          'flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm transition-colors file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-50',
          className
        )}
        onFocus={(e) => {
          justEntered.current = selects;
          if (selects) e.target.select();
          onFocus?.(e);
        }}
        onMouseDown={(e) => {
          // In a box that got the focus by itself, the first click would undo the selection.
          if (justEntered.current && document.activeElement === e.currentTarget) e.preventDefault();
          onMouseDown?.(e);
        }}
        onClick={(e) => {
          const { selectionStart, selectionEnd } = e.currentTarget;
          if (justEntered.current && selectionStart === selectionEnd) e.currentTarget.select();
          justEntered.current = false;
          onClick?.(e);
        }}
        onInput={(e) => {
          justEntered.current = false;
          onInput?.(e);
        }}
      />
    );
  }
);
TextInput.displayName = 'TextInput';

/**
 * A box for a number. A 0 makes way for the first digit, and what is typed stays
 * until the box is left, whatever the screen turns it into meanwhile. Unlike the
 * browser's own number box it doesn't change by the mouse wheel or the arrow
 * keys, and it takes Arabic digits.
 */
const NumberInput = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, value, min, max, step, required, placeholder, title, onFocus, onKeyDown, onBeforeInput, onChange, onBlur, ...props }, ref) => {
    const saved = value === undefined || value === null ? '' : String(value);
    const [typed, setTyped] = React.useState<{ text: string } | null>(null); // null: nobody is in the box
    const text = typed && !overMax(typed.text, max) ? typed.text : saved;

    const box = React.useRef<HTMLInputElement>(null);
    React.useImperativeHandle(ref, () => box.current!);
    const caret = React.useRef<number | 'all' | null>(null);
    const rules = { min, step };
    const answered = React.useRef(true); // whether the screen has dealt with what was typed last

    // A number that changes by itself, such as a form that starts again after Enter, replaces the typed one.
    React.useLayoutEffect(() => {
      if (!typed || !answered.current || numberValue(typed.text) === saved) return;
      caret.current = 'all';
      setTyped({ text: shownOnEntering(saved) });
    }, [saved]); // eslint-disable-line react-hooks/exhaustive-deps

    // Setting the text puts the caret at its end, also when somebody types in the middle.
    React.useLayoutEffect(() => {
      if (caret.current === 'all') box.current?.select();
      else if (caret.current !== null) box.current?.setSelectionRange(caret.current, caret.current);
      caret.current = null;
    });

    const problem = numberProblem(countsAs(text, saved), { min, max, step }, (key, values) => i18n.t(key, values));
    React.useEffect(() => box.current?.setCustomValidity(problem), [problem]);

    return (
      <TextInput
        autoComplete="off"
        {...props}
        ref={box}
        type="text"
        data-number=""
        inputMode={Number.isInteger(Number(step ?? 1)) ? 'numeric' : 'decimal'}
        className={cn(className, problem && !typed && 'border-destructive')}
        title={problem || title}
        value={text}
        required={required && saved === ''}
        // While the box is empty, the number that counts if it is left like this.
        placeholder={typed && !typed.text && saved ? saved : placeholder}
        onFocus={(e) => {
          answered.current = true;
          setTyped({ text: shownOnEntering(saved) });
          onFocus?.(e);
        }}
        onKeyDown={(e) => {
          answered.current = true;
          onKeyDown?.(e);
        }}
        onBeforeInput={(e) => {
          // A key hit by mistake would otherwise clear the selected number.
          if (!typedNumber((e as unknown as { data: string }).data, rules)) e.preventDefault();
          onBeforeInput?.(e);
        }}
        onChange={(e) => {
          const written = e.target.value;
          const next = typedNumber(written, rules);
          const number = numberValue(next);
          caret.current = typedNumber(written.slice(0, e.target.selectionStart ?? written.length), rules).length;
          answered.current = false;
          setTyped({ text: next });
          if (number === numberValue(typed?.text ?? saved)) return;
          if (written !== number) e.target.value = number; // what the screen reads
          onChange?.(e);
        }}
        onBlur={(e) => {
          setTyped(null);
          onBlur?.(e);
        }}
      />
    );
  }
);
NumberInput.displayName = 'NumberInput';

const Input = React.forwardRef<HTMLInputElement, InputProps>((props, ref) =>
  props.type === 'number' ? <NumberInput {...props} ref={ref} /> : <TextInput {...props} ref={ref} />
);
Input.displayName = 'Input';

export { Input };
