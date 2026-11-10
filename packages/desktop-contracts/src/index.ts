import type {
  Agent,
  KnowledgeDocument,
  KnowledgeList,
  AgentDocument,
  AgentDocumentField,
  AgentFileWrite,
  Conversation,
  RuntimeEventEnvelope,
  StoredExecution,
  StoredPendingRequest,
  StoredSteering,
} from "@cwb/runtime-core";
export interface RuntimeSnapshot {
  healthy: boolean;
  closing: boolean;
  agents: Agent[];
  conversations: Conversation[];
  executions: StoredExecution[];
  pending: StoredPendingRequest[];
  steering: StoredSteering[];
  sequence: number;
}
export interface DesktopState {
  status: "starting" | "ready" | "failed" | "stopping";
  message?: string;
}
export interface NativeResponse {
  attempt: number;
  nativeTurnId: string;
  executionId: string;
  requestId: string | number;
  decision?: "accept" | "decline" | "cancel";
  answers?: Record<string, string[]>;
}
export interface AgentDocuments {
  agentId: string;
  prompt: AgentDocument;
  memory: AgentDocument;
  paths: { prompt: string; memory: string };
  writes: AgentFileWrite[];
}
/** Renderer-facing capability interface: no token, filesystem, URL, channel or generic request access. */
export interface DesktopBridge {
  state(): Promise<DesktopState>;
  snapshot(): Promise<RuntimeSnapshot>;
  knowledgeList(input?: { query?: string; offset?: number; limit?: number }): Promise<KnowledgeList>;
  knowledgeDocument(id: string): Promise<KnowledgeDocument>;
  createKnowledgeDocument(input: { id: string; text: string }): Promise<KnowledgeDocument>;
  saveKnowledgeDocument(input: { id: string; expectedHash: string; text: string }): Promise<KnowledgeDocument>;
  chooseDirectory(): Promise<string | undefined>;
  agentDocuments(agentId: string): Promise<AgentDocuments>;
  saveAgentDocument(input: {
    agentId: string;
    field: AgentDocumentField;
    expectedHash: string;
    text: string;
  }): Promise<AgentDocument>;
  createAgent(input: { id: string; engine: "codex"; name?: string }): Promise<Agent>;
  createConversation(input: { id: string; agentId: string; cwd: string; title?: string }): Promise<Conversation>;
  changeDirectory(input: { conversationId: string; cwd: string }): Promise<Conversation>;
  sendMessage(input: { id: string; conversationId: string; input: string }): Promise<StoredExecution>;
  steerMessage(input: {
    id: string;
    conversationId: string;
    executionId: string;
    attempt: number;
    nativeTurnId: string;
    input: string;
  }): Promise<StoredSteering>;
  cancelExecution(id: string): Promise<StoredExecution>;
  reconcileExecution(id: string): Promise<StoredExecution>;
  respond(input: NativeResponse): Promise<void>;
  requestQuit(): Promise<void>;
  onRuntimeEvent(listener: (event: RuntimeEventEnvelope) => void): () => void;
  onState(listener: (state: DesktopState) => void): () => void;
}
