import { apiClient } from '../client';
import type { OAuthConsentRequest } from '../types/requests';
import type { OAuthAuthorizationResponse, OAuthConsentResponse } from '../types/responses';

/** OAuth consent: an app (e.g. Claude, via the MCP server) asking for access to the user's data. */
export const oauthConsentApi = {
    getAuthorization: async (authorizationId: string) => {
        const response = await apiClient.get<OAuthAuthorizationResponse>(
            `/oauth/authorizations/${encodeURIComponent(authorizationId)}`,
        );
        return response.data;
    },

    answer: async (authorizationId: string, action: OAuthConsentRequest['action']) => {
        const response = await apiClient.post<OAuthConsentResponse>(
            `/oauth/authorizations/${encodeURIComponent(authorizationId)}/consent`,
            { action } satisfies OAuthConsentRequest,
        );
        return response.data;
    },
};
