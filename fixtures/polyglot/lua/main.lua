local router = require("app.router")
local models = require "app.models"
local socket = require("socket")

router.start(models)
