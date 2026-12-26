/**
 * Server-only composition of Microsoft Entra authentication and Graph meeting
 * provisioning. Import this from an Edge Function, never from browser code.
 */
import { createTeamsGraphClient, type CreateOrGetMeetingOptions, type TeamsOnlineMeeting } from "./graph-client.ts";
import { createTeamsGraphTokenProvider, type TeamsGraphTokenConfig } from "./graph-token-provider.ts";

export interface TeamsMeetingServiceConfig extends Omit<TeamsGraphTokenConfig, "now"> {
  now?: () => number;
}

export function createTeamsMeetingService(config: TeamsMeetingServiceConfig) {
  const tokenProvider = createTeamsGraphTokenProvider(config);
  const fetchImpl = config.fetchImpl ?? fetch;

  return {
    async createOrGetMeeting(input: CreateOrGetMeetingOptions): Promise<{
      meeting: TeamsOnlineMeeting;
      created: boolean;
    }> {
      const accessToken = await tokenProvider.getAccessToken();
      const graph = createTeamsGraphClient({ accessToken, fetchImpl });
      return await graph.createOrGetMeeting(input);
    },
    clearTokenCache(): void {
      tokenProvider.clearCache();
    },
  };
}
