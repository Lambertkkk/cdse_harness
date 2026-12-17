import * as React from "react";
import { cn } from "../../lib/cn";

/** 滑块：封装原生 range（项目未引 Radix Slider），统一外观与数值回调。 */
export interface SliderProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "type" | "value" | "onChange"> {
  value: number;
  onValueChange: (v: number) => void;
}

export const Slider = React.forwardRef<HTMLInputElement, SliderProps>(
  ({ className, value, onValueChange, ...props }, ref) => (
    <input
      ref={ref}
      type="range"
      value={value}
      onChange={(e) => onValueChange(Number(e.target.value))}
      className={cn("accent-[var(--color-teal)]", className)}
      {...props}
    />
  ),
);
Slider.displayName = "Slider";
