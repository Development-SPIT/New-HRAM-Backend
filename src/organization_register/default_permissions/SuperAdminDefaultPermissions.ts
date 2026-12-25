export const SuperAdminDefaultPermission = [
  // Module 5: Organization Setting
  { module: 5, submodule: 13, actions: { VIEW: true, EDIT: true } }, // Profile
  { module: 5, submodule: 14, actions: { ADD: true, VIEW: true, EDIT: true, DELETE: true, IMPORT: true, EXPORT: true, TOGGLE: true } }, // Branch
  { module: 5, submodule: 15, actions: { ADD: true, VIEW: true, EDIT: true, DELETE: true, TOGGLE: true } }, // Designation
  { module: 5, submodule: 16, actions: { ADD: true, VIEW: true, EDIT: true, DELETE: true, TOGGLE: true } }, // Department
  { module: 5, submodule: 17, actions: { VIEW: true } }, // Subscription
  { module: 5, submodule: 19, actions: { ADD: true, VIEW: true, EDIT: true, DELETE: true } }, // Roles & Permission
  { module: 5, submodule: 20, actions: { ADD: true, VIEW: true, EDIT: true, DELETE: true, IMPORT: true, EXPORT: true, TOGGLE: true } }, // User

  // Module 11: Help & Support
  { module: 11, submodule: 35, actions: { VIEW: true } }, // Getting Started
  { module: 11, submodule: 36, actions: { VIEW: true } }, // Resources
  { module: 11, submodule: 39, actions: { ADD: true, VIEW: true } }, // Send Message
  { module: 11, submodule: 40, actions: { ADD: true, VIEW: true } }, // Support Tickets

  // Module 12: User Profile Setting
  { module: 12, submodule: 41, actions: { EDIT: true } }, // Self Password Reset
  { module: 12, submodule: 42, actions: { VIEW: true, EDIT: true } }, // Profile
  { module: 12, submodule: 43, actions: { EDIT: true } }, // Theme
  { module: 12, submodule: 44, actions: { EDIT: true } }, // Sidebar Preferences
];
