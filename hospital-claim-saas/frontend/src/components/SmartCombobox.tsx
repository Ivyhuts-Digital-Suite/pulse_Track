import { useEffect, useRef, useState } from "react";

export interface SmartComboboxProps {
  id: string;
  value: string;
  options: string[];
  onChange: (value: string) => void;
  menuHeading?: string;
  optionLabels?: ReadonlyMap<string, string>;
  required?: boolean;
  maxLength?: number;
  disabled?: boolean;
  className?: string;
  placeholder?: string;
}

function highlightMatch(option: string, query: string) {
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const matchIndex = normalizedQuery ? option.toLocaleLowerCase().indexOf(normalizedQuery) : -1;
  if (matchIndex < 0) return option;
  const matchEnd = matchIndex + normalizedQuery.length;
  return (
    <>
      {option.slice(0, matchIndex)}
      <mark className="rounded-sm bg-amber-100 text-inherit">{option.slice(matchIndex, matchEnd)}</mark>
      {option.slice(matchEnd)}
    </>
  );
}

export function SmartCombobox({
  id,
  value,
  options,
  onChange,
  menuHeading,
  optionLabels,
  required = false,
  maxLength = 120,
  disabled = false,
  className = "",
  placeholder,
}: SmartComboboxProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const containerRef = useRef<HTMLDivElement>(null);
  const normalizedQuery = value.trim().toLocaleLowerCase();
  const matchingOptions = options
    .filter((option) => !normalizedQuery || (optionLabels?.get(option) ?? option).toLocaleLowerCase().includes(normalizedQuery))
    .slice(0, 40);
  const menuIsVisible = isOpen && matchingOptions.length > 0;

  useEffect(() => {
    function closeOnOutsidePointer(event: PointerEvent): void {
      if (event.target instanceof Node && !containerRef.current?.contains(event.target)) {
        setIsOpen(false);
      }
    }

    document.addEventListener("pointerdown", closeOnOutsidePointer);
    return () => document.removeEventListener("pointerdown", closeOnOutsidePointer);
  }, []);

  return (
    <div ref={containerRef} className={`relative mt-1 ${className}`}>
      <input
        id={id}
        required={required}
        disabled={disabled}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={menuIsVisible}
        aria-controls={`${id}-options`}
        aria-activedescendant={menuIsVisible && activeIndex >= 0 && activeIndex < matchingOptions.length ? `${id}-option-${activeIndex}` : undefined}
        autoComplete="off"
        maxLength={maxLength}
        placeholder={placeholder}
        value={value}
        onFocus={() => {
          setIsOpen(true);
          setActiveIndex(-1);
        }}
        onClick={() => setIsOpen(true)}
        onChange={(event) => {
          onChange(event.target.value);
          setActiveIndex(-1);
          setIsOpen(true);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            setIsOpen(false);
          } else if (event.key === "ArrowDown" && matchingOptions.length > 0) {
            event.preventDefault();
            setIsOpen(true);
            setActiveIndex((index) => Math.min(index < 0 ? 0 : index + 1, matchingOptions.length - 1));
          } else if (event.key === "ArrowUp" && matchingOptions.length > 0) {
            event.preventDefault();
            setIsOpen(true);
            setActiveIndex((index) => Math.max(index - 1, 0));
          } else if (event.key === "Enter" && menuIsVisible && activeIndex >= 0 && matchingOptions[activeIndex]) {
            event.preventDefault();
            onChange(matchingOptions[activeIndex]);
            setIsOpen(false);
          }
        }}
        className="w-full rounded-lg border border-slate-300 py-2 pl-3 pr-9 text-sm outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-100 disabled:bg-slate-50"
      />
      <button
        type="button"
        tabIndex={-1}
        aria-label="Show available options"
        aria-expanded={menuIsVisible}
        disabled={disabled}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => setIsOpen((open) => !open)}
        className="absolute inset-y-0 right-0 flex w-9 items-center justify-center text-sm text-slate-400 transition hover:text-slate-700 disabled:cursor-not-allowed"
      >
        ▾
      </button>
      {menuIsVisible && (
        <div
          id={`${id}-options`}
          role="listbox"
          className="absolute left-0 right-0 top-full z-30 mt-1 max-h-56 overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg"
        >
          {menuHeading && <p className="border-b border-slate-100 px-3 py-2 text-xs font-medium text-slate-500">{menuHeading}</p>}
          {matchingOptions.map((option, index) => (
            <button
              key={option}
              id={`${id}-option-${index}`}
              type="button"
              role="option"
              aria-selected={value === option}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                onChange(option);
                setActiveIndex(-1);
                setIsOpen(false);
              }}
              className={`block w-full px-3 py-2 text-left text-sm ${index === activeIndex ? "bg-teal-50 text-teal-900" : "text-slate-700 hover:bg-teal-50 hover:text-teal-900"}`}
            >
              {highlightMatch(optionLabels?.get(option) ?? option, value)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
