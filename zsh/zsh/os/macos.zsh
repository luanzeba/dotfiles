if (( $+commands[arch] )); then
	# amd64 mac with homebrew (probably)
	# Add path based on current (emulated) arch
	ARCH=$(arch)
	ORIGINAL_PATH=$PATH

	if [ $ARCH = 'i386' ]; then
		# i386 should not mean x86_64 and I don't know why apple pretends it does
		ARCH=x86_64
		export HOMEBREW_PREFIX=/usr/local
	else
		export HOMEBREW_PREFIX=/opt/homebrew
	fi
	path=(
		$HOMEBREW_PREFIX/{bin,sbin}
		$path
	)
else
	# Intel mac or Linux. Add /usr/local
	path=(
		/usr/local/{bin,sbin}
		$path
	)
fi

# Without Xcode, SourceKit-based tools (SwiftLint) can't find sourcekitdInProc.
# Command Line Tools ships it; TOOLCHAIN_DIR tells SourceKitten where to look.
# Needed for ~/beta/config-service iOS development
if [[ -z $TOOLCHAIN_DIR && $(xcode-select -p 2>/dev/null) == /Library/Developer/CommandLineTools ]]; then
	export TOOLCHAIN_DIR=/Library/Developer/CommandLineTools
fi

x86() { arch -arch x86_64 -e "PATH=$ORIGINAL_PATH" zsh }
arm() { arch -arch arm64  -e "PATH=$ORIGINAL_PATH" zsh }

alias icloud="$HOME/Library/Mobile\ Documents/com~apple~CloudDocs/"

# The devbox's dev servers open in this Mac's browser through its portless in wildcard mode
# (dotfiles devbox/devserver/README.md). The LaunchDaemon keeps its own copy in its plist, but
# `portless service install` and `portless proxy start` read this, so a reinstall or a proxy
# started from a shell (config-service's predev) stays in wildcard mode.
export PORTLESS_WILDCARD=1
