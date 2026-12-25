export const userDefaultPermission = [
  // Module 5: Organization Setting
  { module: 5, submodule: 13, actions: { VIEW: true } }, // Profile

  // Module 11: Help & Support
  { module: 11, submodule: 35, actions: { VIEW: true } }, // Getting Started
  { module: 11, submodule: 36, actions: { VIEW: true } }, // Resources

  // Module 12: User Profile Setting
  { module: 12, submodule: 41, actions: { EDIT: true } }, // Self Password Reset
  { module: 12, submodule: 42, actions: { VIEW: true, EDIT: true } }, // Profile
  { module: 12, submodule: 43, actions: { EDIT: true } }, // Theme
  { module: 12, submodule: 44, actions: { EDIT: true } }, // Sidebar Preferences
];
