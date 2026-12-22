import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { Field, FieldError } from "./field";
import { FieldDescription } from "./field-description";
import { Label } from "./label";
import { NativeSelect } from "./native-select";

it("retains native form controls, accessible hints and explicit field errors", () => {
  const onChange = vi.fn();
  const { rerender } = render(
    <form aria-label="配置">
      <Field>
        <Label htmlFor="model">模型</Label>
        <NativeSelect
          id="model"
          name="model"
          defaultValue=""
          required
          onChange={onChange}
          aria-describedby="hint error"
          aria-invalid
        >
          <option value="">未设置</option>
          <option value="m">模型 M</option>
        </NativeSelect>
        <FieldDescription id="hint">选择模型</FieldDescription>
        <FieldError id="error">需要选择</FieldError>
      </Field>
    </form>,
  );
  const select = screen.getByRole("combobox", { name: "模型" }) as HTMLSelectElement;
  expect(select).toHaveAccessibleDescription("选择模型 需要选择");
  expect(select.checkValidity()).toBe(false);
  fireEvent.change(select, { target: { value: "m" } });
  expect(onChange).toHaveBeenCalledOnce();
  expect(new FormData(screen.getByRole("form") as HTMLFormElement).get("model")).toBe("m");
  rerender(
    <fieldset disabled>
      <Field>
        <Label htmlFor="model">模型</Label>
        <NativeSelect id="model">
          <option>模型 M</option>
        </NativeSelect>
      </Field>
    </fieldset>,
  );
  expect(screen.getByRole("combobox", { name: "模型" })).toBeDisabled();
});
