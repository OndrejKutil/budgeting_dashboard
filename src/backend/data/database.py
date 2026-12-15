import logging

from supabase.client import Client, ClientOptions, create_client

from ..helper import environment as env

# Create logger for this module
logger = logging.getLogger(__name__)

def get_db_client(access_token: str | None = None) -> Client:
    """
    Create and return a Supabase client.
    
    Args:
        access_token: Optional access token for authentication. 
                      If provided, the client will be authenticated with this token.
                      If not provided, the client will use the anonymous key (public access).
    
    Returns:
        Client: Authenticated (or anonymous) Supabase client
        
    Raises:
        EnvironmentError: If environment variables are missing
    """
    project_url = env.PROJECT_URL
    anon_key = env.ANON_KEY
    
    if not project_url or not anon_key:
        logger.error('Environment variables PROJECT_URL or ANON_KEY are not set.')
        raise OSError('Missing environment variables for database connection.')
    
    # Disable auto_refresh_token - the frontend is responsible for token refresh
    # This prevents the backend from rotating tokens without the frontend knowing.
    # flow_type="implicit": supabase-py 2.x defaults to PKCE, which would make OAuth and
    # password-reset links return `?code=` (needing a verifier this throwaway client never
    # keeps) instead of the `#access_token=` fragment the frontend's AuthCallback reads.
    options = ClientOptions(
        auto_refresh_token=False,
        persist_session=False,
        flow_type="implicit",
    )
    
    client: Client = create_client(project_url, anon_key, options=options)
    
    if access_token:
        try:
            client.postgrest.auth(access_token)
        except AttributeError:
             # Fallback if postgrest attribute is missing or different in this version
             # Try setting header directly if possible, or log warning
             logger.warning("client.postgrest.auth failed with AttributeError, attempting fallback")
             if hasattr(client, "options") and hasattr(client.options, "headers"):
                 client.options.headers.update({"Authorization": f"Bearer {access_token}"})
             else:
                 # If we can't set auth, we should probably raise to avoid security issues
                 # or returning public data when private data is expected.
                 logger.error("Could not set authentication on Supabase client")
                 raise
        except Exception as e:
            logger.error(f"Failed to set authentication token: {str(e)}")
            raise
        
    return client


def get_service_db_client() -> Client:
    """
    Create a Supabase client using the service role key for account deletion.
    This must only be used after authenticating the current user at the API layer.
    """
    project_url = env.PROJECT_URL
    service_role_key = env.SERVICE_ROLE_KEY

    if not project_url or not service_role_key:
        logger.error('Environment variables PROJECT_URL or SERVICE_ROLE_KEY are not set.')
        raise OSError('Missing environment variables for service database connection.')

    options = ClientOptions(
        auto_refresh_token=False,
        persist_session=False,
        flow_type="implicit",
    )

    return create_client(project_url, service_role_key, options=options)
