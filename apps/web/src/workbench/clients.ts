import { ChromeLayoutClient } from "./layout/chrome-client";
import { RemoteConversationPanes, remotePaneRegistry } from "./features/conversation/remote-panes";
import { ConversationPaneRegistry } from "./features/conversation/pane-registry";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import { OwnedServerClient } from "./features/local-server/client";
import { AgentSetupClient } from "./features/agent-setup/client";
import { QuickConversationClient } from "./features/quick-conversation/client";
import { ConversationTitlesClient } from "./features/quick-conversation/titles";
import { PreferencesClient } from "./features/preferences/client";
import { EngineConfigurationsClient } from "./features/engine-configurations/client";
import { BrowserClient } from "./features/browser/client";
import { ProjectClient } from "./features/projects/client";
import { AgentDocumentsClient } from "./features/agent-documents/client";
import { KnowledgeClient } from "./features/knowledge/client";
import { CronClient } from "./features/cron/client";
import { ResourceClient } from "./features/resources/client";
import { DevicesClient } from "./features/devices/client";
import { ExecutionPreferencesSources } from "./features/execution-preferences/sources";
import { GroupsClient } from "./features/groups-client";

/** One bridge generation owns one complete set of feature stores and drafts. */
export class WorkbenchClients {
  readonly agentSetupClient: AgentSetupClient;
  readonly quickClient: QuickConversationClient;
  readonly conversationPanes: ConversationPaneRegistry;
  readonly titlesClient: ConversationTitlesClient;
  readonly preferencesClient: PreferencesClient;
  readonly projectClient: ProjectClient;
  readonly groupsClient: GroupsClient;
  readonly ownedServerClient: OwnedServerClient;
  readonly devicesClient: DevicesClient;
  readonly remoteConversationPanes: RemoteConversationPanes;
  readonly engineConfigurationsClient: EngineConfigurationsClient;
  readonly resourceClient: ResourceClient;
  readonly cronClient: CronClient;
  readonly knowledgeClient: KnowledgeClient;
  readonly agentDocumentsClient: AgentDocumentsClient;
  readonly browserClient: BrowserClient;
  readonly chromeClient: ChromeLayoutClient;
  readonly executionPreferencesSources: ExecutionPreferencesSources;

  constructor(bridge: DesktopBridge) {
    this.agentSetupClient = new AgentSetupClient(bridge);
    this.quickClient = new QuickConversationClient(bridge);
    this.conversationPanes = new ConversationPaneRegistry(bridge, this.quickClient);
    this.titlesClient = new ConversationTitlesClient(bridge);
    this.preferencesClient = new PreferencesClient(bridge);
    this.projectClient = new ProjectClient(bridge);
    this.groupsClient = new GroupsClient(bridge);
    this.ownedServerClient = new OwnedServerClient(bridge);
    this.devicesClient = new DevicesClient(bridge);
    this.remoteConversationPanes = remotePaneRegistry(this.devicesClient);
    this.executionPreferencesSources = new ExecutionPreferencesSources(bridge, this.devicesClient);
    this.engineConfigurationsClient = new EngineConfigurationsClient(bridge);
    this.resourceClient = new ResourceClient(bridge);
    this.cronClient = new CronClient(bridge);
    this.knowledgeClient = new KnowledgeClient(bridge);
    this.agentDocumentsClient = new AgentDocumentsClient(bridge);
    this.browserClient = new BrowserClient(bridge);
    this.chromeClient = new ChromeLayoutClient(bridge, this.browserClient);
  }
}
