import { useEffect, useRef } from "react";
import Select from "@douyinfe/semi-ui/lib/es/select";
import type { SelectProps } from "@douyinfe/semi-ui/lib/es/select";
import { IconChevronDown } from "@douyinfe/semi-icons";

/** Semi 2.105 retains a dangling active option ID after its closed portal is removed.
 * Scope the metadata correction to this feature; open-list keyboard ownership stays in Semi.
 */
export function ExecutionOptionsSelect(props: SelectProps) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = host.current;
    if (!node) return;
    const correctClosedMetadata = () => {
      const combo = node.querySelector('[role="combobox"]');
      if (combo?.getAttribute("aria-expanded") === "false") combo.removeAttribute("aria-activedescendant");
    };
    const observer = new MutationObserver(correctClosedMetadata);
    observer.observe(node, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["aria-expanded", "aria-activedescendant"],
    });
    correctClosedMetadata();
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={host}>
      <Select {...props} defaultActiveFirstOption={false} arrowIcon={<IconChevronDown aria-hidden />} />
    </div>
  );
}
