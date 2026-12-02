import {
  coreServices,
  createBackendModule,
} from '@backstage/backend-plugin-api';
import { scaffolderActionsExtensionPoint } from '@backstage/plugin-scaffolder-node';
import { createServiceNowCmdbPublishAction } from './actions/publishEntity';

/**
 * RHDH 1.10 Scaffolder backend module registering `servicenow:cmdb:publish`
 * for two-step ServiceNow API token acquisition and custom CMDB entity publishing.
 *
 * @public
 */
export const servicenowCmdbModule = createBackendModule({
  pluginId: 'scaffolder',
  moduleId: 'servicenow-cmdb',
  register(env) {
    env.registerInit({
      deps: {
        scaffolderActions: scaffolderActionsExtensionPoint,
        config: coreServices.rootConfig,
      },
      async init({ scaffolderActions, config }) {
        scaffolderActions.addActions(
          createServiceNowCmdbPublishAction({ config }),
        );
      },
    });
  },
});
