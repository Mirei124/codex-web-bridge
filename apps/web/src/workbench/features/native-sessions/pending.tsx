import { useId, useState } from "react";
import type { NativeWirePending } from "@cwb/runtime-core";
import { Confirmation, ConfirmationActions, ConfirmationText } from "../../components/ui/confirmation";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Input } from "../../components/ui/input";
import { NativeSelect } from "../../components/ui/native-select";
import { Label } from "../../components/ui/label";

export function NativePendingRequest({
  request,
  busy,
  onApprove,
  onAnswer,
}: {
  request: NativeWirePending;
  busy: boolean;
  onApprove(decision: "accept" | "decline" | "cancel"): void;
  onAnswer(answers: Record<string, string[]>): void;
}) {
  const prefix = useId();
  const [answers, setAnswers] = useState<Record<string, string[]>>({});
  return (
    <Confirmation>
      <strong>{request.title}</strong>
      {[request.approval?.command, request.approval?.path, request.approval?.host, request.approval?.reason]
        .filter(Boolean)
        .map((item, index) => (
          <ConfirmationText key={index}>{item}</ConfirmationText>
        ))}
      <ConfirmationActions>
        {request.approval?.decisions.map((decision) => (
          <Button key={decision} variant="outline" size="sm" disabled={busy} onClick={() => onApprove(decision)}>
            {decision === "accept" ? "允许本次" : decision === "decline" ? "拒绝" : "取消请求"}
          </Button>
        ))}
      </ConfirmationActions>
      {request.questions?.map((question, index) => (
        <fieldset key={question.id}>
          <legend>{question.question}</legend>
          {!question.options.length && (
            <Input
              aria-label={question.question}
              disabled={busy}
              value={answers[question.id]?.[0] ?? ""}
              onChange={(event) => setAnswers({ ...answers, [question.id]: [event.currentTarget.value] })}
            />
          )}
          {question.options.length > 0 &&
            (question.multiSelect ? (
              question.options.map((option, optionIndex) => {
                const id = `${prefix}-${index}-${optionIndex}`;
                const selected = answers[question.id] ?? [];
                return (
                  <div key={optionIndex} className="flex items-center gap-2">
                    <Checkbox
                      id={id}
                      checked={selected.includes(option)}
                      disabled={busy}
                      onCheckedChange={(checked) =>
                        setAnswers({
                          ...answers,
                          [question.id]:
                            checked === true ? [...selected, option] : selected.filter((value) => value !== option),
                        })
                      }
                    />
                    <Label htmlFor={id}>{option}</Label>
                  </div>
                );
              })
            ) : (
              <NativeSelect
                aria-label={question.question}
                value={answers[question.id]?.[0] ?? ""}
                disabled={busy}
                onChange={(event) => setAnswers({ ...answers, [question.id]: [event.currentTarget.value] })}
              >
                <option value="">请选择</option>
                {question.options.map((option, index) => (
                  <option key={index} value={option}>
                    {option}
                  </option>
                ))}
              </NativeSelect>
            ))}
        </fieldset>
      ))}
      {request.questions?.length ? (
        <Button
          size="sm"
          disabled={busy || !request.questions.every((q) => answers[q.id]?.some((answer) => answer.trim()))}
          onClick={() => onAnswer(answers)}
        >
          提交原生回答
        </Button>
      ) : null}
    </Confirmation>
  );
}
