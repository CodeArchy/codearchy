local user = require("app.models.user")

local M = {}

function M.start(models)
  return user.new(models)
end

return M
