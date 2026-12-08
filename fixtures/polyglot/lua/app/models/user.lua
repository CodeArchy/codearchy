local User = {}

function User.new(attrs)
  return setmetatable(attrs or {}, { __index = User })
end

function User:name()
  return self.first .. " " .. self.last
end

return User
