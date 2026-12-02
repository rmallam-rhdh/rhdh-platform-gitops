/**
 * Generic RHDH 1.10 Scaffolder backend module for two-step ServiceNow API token
 * exchange and custom CMDB entity publishing.
 *
 * @packageDocumentation
 */

export {
  createServiceNowCmdbPublishAction,
  type CreateServiceNowCmdbPublishActionOptions,
} from './actions/publishEntity';
export { servicenowCmdbModule as default } from './module';
