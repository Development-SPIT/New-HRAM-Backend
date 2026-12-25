/** Template groups of the Billing notification templates that HRMS fills in. */
export enum AccountTypesEnum {
  User = 'User',
  RoleCreation = 'RoleCreation',
  SubscriptionExpiry = 'SubscriptionExpiry',
  BranchCreation = 'BranchCreation',
  DepartmentCreation = 'DepartmentCreation',
  /** Name used by Billing's template for the branch import (event 55). */
  AssetStockSerialCreation = 'AssetStockSerialCreation',
  SupportTicketsCreation = 'SupportTicketsCreation',
}
