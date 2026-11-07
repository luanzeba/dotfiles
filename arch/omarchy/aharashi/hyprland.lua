local active_border_color = { colors = { "rgba(f4c430ee)", "rgba(d77561ee)" }, angle = 45 }
local inactive_border_color = "rgba(0f3857aa)"

hl.config({
  general = {
    col = {
      active_border = active_border_color,
      inactive_border = inactive_border_color,
    },
  },
  group = {
    col = {
      border_active = active_border_color,
      border_inactive = inactive_border_color,
    },
  },
})
