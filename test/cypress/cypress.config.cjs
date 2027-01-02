const { defineConfig } = require('cypress');

module.exports = defineConfig({
  video: false,
  screenshotOnRunFailure: false,
  e2e: {
    specPattern: 'e2e/*.cy.js',
    supportFile: false,
    fileServerFolder: 'pages',
    defaultCommandTimeout: 3000,
  },
});
