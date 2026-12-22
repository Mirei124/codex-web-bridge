import { Label } from "../components/ui/label";
import { Field, FieldError } from "../components/ui/field";
import "./agent-profile.css";
import { useEffect, useId, useRef, useState } from "react";
import { agentAvatarAnimals, isAgentAvatar, type Agent, type AgentProfileUpdate } from "@cwb/runtime-core";
import { ImageUp } from "lucide-react";
import { AvatarPreview } from "../components/ui/avatar-preview";
import { IconButton } from "../components/ui/icon-button";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { errorMessage } from "../client";
import { unwrap } from "../wire-result";
import cat from "./avatar-assets/cat.svg?inline";
import dog from "./avatar-assets/dog.svg?inline";
import fox from "./avatar-assets/fox.svg?inline";
import panda from "./avatar-assets/panda.svg?inline";
import rabbit from "./avatar-assets/rabbit.svg?inline";
import koala from "./avatar-assets/koala.svg?inline";
import tiger from "./avatar-assets/tiger.svg?inline";
import penguin from "./avatar-assets/penguin.svg?inline";

// OpenMoji 15.1.0, CC BY-SA 4.0. Original SVG bytes from the approved workbench design.
const animalImages = {
  "🐱": cat,
  "🐶": dog,
  "🦊": fox,
  "🐼": panda,
  "🐰": rabbit,
  "🐨": koala,
  "🐯": tiger,
  "🐧": penguin,
} as const;

function animalImage(avatar: string | undefined) {
  const animal = agentAvatarAnimals.find((value) => value === avatar);
  return animal === undefined ? undefined : animalImages[animal];
}

function avatarInitial(name: string | undefined) {
  return Array.from(name?.trim() ?? "")[0] ?? "A";
}

function avatarImage(value: string | null | undefined) {
  const avatar = isAgentAvatar(value) ? value : undefined;
  const animal = animalImage(avatar);
  return { animal, image: animal ?? (avatar?.startsWith("data:image/png;") ? avatar : undefined) };
}

export function AgentAvatar({ agent, className }: { agent: Pick<Agent, "name" | "avatar">; className?: string }) {
  const { animal, image } = avatarImage(agent.avatar);
  return (
    <span className={`agent-avatar ${className ?? ""}`} aria-hidden data-animal={!!animal || undefined}>
      {image ? (
        <img src={image} alt="" className={animal ? "object-contain" : "object-cover"} />
      ) : (
        avatarInitial(agent.name)
      )}
    </span>
  );
}

async function resizeAvatar(file: File) {
  if (file.size > 8_000_000 || !["image/png", "image/jpeg", "image/webp"].includes(file.type))
    throw Error("请选择不超过 8 MB 的 PNG、JPEG 或 WebP 图片。");
  const image = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 64;
    canvas.height = 64;
    const context = canvas.getContext("2d");
    if (!context) throw Error("无法调整图片大小。");
    const side = Math.min(image.width, image.height);
    context.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, 64, 64);
    const png = canvas.toDataURL("image/png");
    if (!isAgentAvatar(png)) throw Error("无法保存这张头像。");
    return png;
  } finally {
    image.close();
  }
}

export function AgentAvatarPicker({
  name,
  avatar,
  disabled,
  onBusy,
  onChange,
}: {
  name: string;
  avatar?: string | null;
  disabled?: boolean;
  onBusy: (busy: boolean) => void;
  onChange: (avatar: string | null) => void;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const uploadErrorId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const { animal, image } = avatarImage(avatar);
  const initial = avatarInitial(name);
  const choose = (avatar: string | null) => {
    setError(undefined);
    onChange(avatar);
  };
  return (
    <Field asChild>
      <fieldset disabled={disabled || busy} className="agent-profile-avatar relative">
        <legend className="sr-only">头像</legend>
        <span aria-hidden>头像</span>
        <div className="flex min-w-0 flex-col gap-2">
          <AvatarPreview label="当前头像" image={image} fallback={initial} />
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="候选头像">
            <IconButton
              size="icon-sm"
              label="选择头像 名称首字"
              icon={<span>{initial}</span>}
              variant={!image ? "secondary" : "outline"}
              aria-pressed={!image}
              onClick={() => choose(null)}
            />
            {agentAvatarAnimals.map((candidate) => (
              <IconButton
                key={candidate}
                size="icon-sm"
                label={"选择头像 " + candidate}
                icon={<img src={animalImages[candidate]} alt="" className="size-6 object-contain" />}
                variant={avatar === candidate ? "secondary" : "outline"}
                aria-pressed={avatar === candidate}
                onClick={() => choose(candidate)}
              />
            ))}
            <IconButton
              size="icon-sm"
              label="上传本地图片"
              aria-describedby={error ? uploadErrorId : undefined}
              aria-invalid={!!error}
              icon={<ImageUp aria-hidden />}
              variant={image && !animal ? "secondary" : "outline"}
              aria-pressed={!!image && !animal}
              onClick={() => fileInput.current?.click()}
            />
          </div>
          <Input
            ref={fileInput}
            type="file"
            hidden
            aria-label="选择头像图片"
            accept="image/png,image/jpeg,image/webp"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (!file) return;
              setBusy(true);
              onBusy(true);
              setError(undefined);
              void resizeAvatar(file)
                .then(choose)
                .catch((failure) => setError(errorMessage(failure, "无法读取图片。")))
                .finally(() => {
                  setBusy(false);
                  onBusy(false);
                });
            }}
          />
        </div>
        {error && <FieldError id={uploadErrorId}>{error}</FieldError>}
      </fieldset>
    </Field>
  );
}

function AgentAvatarAttribution() {
  const [licenseError, setLicenseError] = useState(false);
  const openLicense = (event: React.MouseEvent<HTMLAnchorElement>) => {
    const bridge = window.workbench;
    if (!bridge?.openPreviewAddress) return;
    event.preventDefault();
    setLicenseError(false);
    void unwrap(bridge.openPreviewAddress({ address: event.currentTarget.href })).catch(() => setLicenseError(true));
  };
  return (
    <small className="agent-avatar-credit">
      内置头像由{" "}
      <a href="https://openmoji.org/" target="_blank" rel="noopener noreferrer" onClick={openLicense}>
        OpenMoji
      </a>{" "}
      提供 ·{" "}
      <a
        href="https://creativecommons.org/licenses/by-sa/4.0/"
        target="_blank"
        rel="noopener noreferrer"
        onClick={openLicense}
      >
        CC BY-SA 4.0
      </a>
      {licenseError && <span role="status">无法打开链接，请复制地址。</span>}
    </small>
  );
}

export function AgentProfileForm({
  agent,
  ready,
  save,
  onDirty,
}: {
  agent: Agent;
  ready: boolean;
  save(profile: AgentProfileUpdate): Promise<Agent>;
  onDirty(value: boolean): void;
}) {
  const id = useId();
  const fromAgent = (value: Agent): AgentProfileUpdate => ({
    name: value.name ?? value.id,
    avatar: value.avatar ?? null,
    expectedRevision: value.profileRevision ?? 0,
  });
  const [draft, setDraft] = useState(() => fromAgent(agent));
  const [baseline, setBaseline] = useState(draft);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const changed = draft.name.trim() !== baseline.name || draft.avatar !== baseline.avatar;
  const latest = agent.profileRevision ?? 0;
  const conflict = latest > draft.expectedRevision;
  useEffect(() => {
    onDirty(changed || busy);
  }, [changed, busy, onDirty]);
  useEffect(() => {
    if (!changed && conflict && !busy) {
      const value = fromAgent(agent);
      setBaseline(value);
      setDraft(value);
    }
  }, [agent, busy, changed, conflict]);
  return (
    <form
      className="agent-profile-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (busy || !ready || conflict || !changed || !draft.name.trim()) return;
        setBusy(true);
        setError(undefined);
        void save({ ...draft, name: draft.name.trim() })
          .then((saved) => {
            const value = fromAgent(saved);
            setBaseline(value);
            setDraft(value);
          })
          .catch((failure) => setError(errorMessage(failure, "无法确认 Agent 资料保存结果。")))
          .finally(() => setBusy(false));
      }}
    >
      <Field>
        <Label htmlFor={id + "-name"}>Agent 名称</Label>
        <Input
          id={id + "-name"}
          value={draft.name}
          maxLength={100}
          required
          disabled={!ready || busy}
          onChange={(event) => setDraft({ ...draft, name: event.target.value })}
        />
      </Field>
      <AgentAvatarPicker
        name={draft.name}
        avatar={draft.avatar}
        disabled={!ready || busy}
        onBusy={setBusy}
        onChange={(avatar) => setDraft((current) => ({ ...current, avatar }))}
      />
      <AgentAvatarAttribution />
      {conflict && (
        <div role="status">
          Agent 资料已更新。当前草稿仍保留。
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              const value = fromAgent(agent);
              setDraft(value);
              setBaseline(value);
              setError(undefined);
            }}
          >
            采用最新资料
          </Button>
        </div>
      )}
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      <Button type="submit" disabled={!ready || busy || conflict || !changed || !draft.name.trim()}>
        保存资料
      </Button>
    </form>
  );
}
