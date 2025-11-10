// Falcon-like Discord Invite Tracker (Railway-ready)

const { Client, GatewayIntentBits, ApplicationCommandOptionType, PermissionsBitField } = require('discord.js');
const fs = require('fs');
const path = require('path');

const TOKEN = process.env.BOT_TOKEN;
if (!TOKEN) {
  console.error('❌ Missing BOT_TOKEN environment variable.');
  process.exit(1);
}

const DATA_DIR = path.join(__dirname, 'data');
const INVITES_FILE = path.join(DATA_DIR, 'invites.json');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

function loadJSON(file, fallback = {}) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8') || 'null') || fallback; }
  catch (e) { return fallback; }
}
function saveJSON(file, obj) { fs.writeFileSync(file, JSON.stringify(obj, null, 2)); }

const invitesDB = loadJSON(INVITES_FILE, {});
const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers] });

const inviteCache = new Map();

client.once('ready', async () => {
  console.log(`✅ Logged in as ${client.user.tag}`);

  const commands = [
    {
      name: 'invites',
      description: 'Show invite count of a user (or yourself)',
      options: [{ name: 'user', description: 'The user', type: ApplicationCommandOptionType.User, required: false }]
    },
    {
      name: 'addinvites',
      description: 'Add invite credits to a user (admin only)',
      options: [
        { name: 'user', description: 'Target user', type: ApplicationCommandOptionType.User, required: true },
        { name: 'amount', description: 'Number of invites to add', type: ApplicationCommandOptionType.Integer, required: true }
      ]
    },
    {
      name: 'removeinvites',
      description: 'Remove invite credits from a user (admin only)',
      options: [
        { name: 'user', description: 'Target user', type: ApplicationCommandOptionType.User, required: true },
        { name: 'amount', description: 'Number of invites to remove', type: ApplicationCommandOptionType.Integer, required: true }
      ]
    },
    {
      name: 'resetinvites',
      description: 'Reset invite(s) for a user or all members (admin only)',
      options: [
        { name: 'user', description: 'Target user (omit to reset ALL)', type: ApplicationCommandOptionType.User, required: false }
      ]
    },
    {
      name: 'inviteleaderboard',
      description: 'Show the top inviters leaderboard',
      options: [
        { name: 'top', description: 'Number of top inviters to show (default 10)', type: ApplicationCommandOptionType.Integer, required: false }
      ]
    }
  ];

  for (const guild of client.guilds.cache.values()) {
    await guild.commands.set(commands);
    console.log(`⚙️ Registered commands for ${guild.name}`);
    await cacheGuildInvites(guild.id);
  }
});

async function cacheGuildInvites(guildId) {
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return;
  try {
    const invites = await guild.invites.fetch();
    const map = new Map();
    invites.forEach(inv => map.set(inv.code, inv.uses));
    inviteCache.set(guildId, map);
    if (!invitesDB[guildId]) { invitesDB[guildId] = {}; saveJSON(INVITES_FILE, invitesDB); }
  } catch {
    console.warn(`⚠️ Could not fetch invites for guild ${guildId}`);
  }
}

client.on('inviteCreate', invite => cacheGuildInvites(invite.guild.id));
client.on('inviteDelete', invite => cacheGuildInvites(invite.guild.id));

client.on('guildMemberAdd', async (member) => {
  const guild = member.guild;
  try {
    const newInvs = await guild.invites.fetch();
    const oldMap = inviteCache.get(guild.id) || new Map();

    let inviterId = null;
    for (const inv of newInvs.values()) {
      const oldUses = oldMap.get(inv.code) || 0;
      if (inv.uses > oldUses) {
        inviterId = inv.inviter?.id || null;
        break;
      }
    }

    const freshMap = new Map();
    newInvs.forEach(inv => freshMap.set(inv.code, inv.uses));
    inviteCache.set(guild.id, freshMap);

    if (!invitesDB[guild.id]) invitesDB[guild.id] = {};
    if (inviterId) {
      invitesDB[guild.id][inviterId] = (invitesDB[guild.id][inviterId] || 0) + 1;
      saveJSON(INVITES_FILE, invitesDB);
    }
  } catch (err) {
    console.warn('⚠️ Error on guildMemberAdd:', err);
    cacheGuildInvites(guild.id);
  }
});

client.on('interactionCreate', async interaction => {
  if (!interaction.isChatInputCommand()) return;
  const { commandName } = interaction;

  function requireAdmin() {
    if (!interaction.memberPermissions?.has(PermissionsBitField.Flags.ManageGuild)) {
      interaction.reply({ content: '🚫 You need Manage Server permission to use this.', ephemeral: true });
      return false;
    }
    return true;
  }

  if (commandName === 'invites') {
    const target = interaction.options.getUser('user') || interaction.user;
    const count = (invitesDB[interaction.guildId] && invitesDB[interaction.guildId][target.id]) || 0;
    return interaction.reply({ content: `${target.tag} has **${count}** invite(s).` });
  }

  if (commandName === 'addinvites') {
    if (!requireAdmin()) return;
    const user = interaction.options.getUser('user');
    const amount = interaction.options.getInteger('amount');
    if (!invitesDB[interaction.guildId]) invitesDB[interaction.guildId] = {};
    invitesDB[interaction.guildId][user.id] = (invitesDB[interaction.guildId][user.id] || 0) + Math.max(0, amount);
    saveJSON(INVITES_FILE, invitesDB);
    return interaction.reply({ content: `✅ Added ${amount} invite(s) to ${user.tag}. Total: **${invitesDB[interaction.guildId][user.id]}**.` });
  }

  if (commandName === 'removeinvites') {
    if (!requireAdmin()) return;
    const user = interaction.options.getUser('user');
    const amount = interaction.options.getInteger('amount');
    if (!invitesDB[interaction.guildId]) invitesDB[interaction.guildId] = {};
    invitesDB[interaction.guildId][user.id] = Math.max(0, (invitesDB[interaction.guildId][user.id] || 0) - Math.max(0, amount));
    saveJSON(INVITES_FILE, invitesDB);
    return interaction.reply({ content: `✅ Removed ${amount} invite(s) from ${user.tag}. Total: **${invitesDB[interaction.guildId][user.id]}**.` });
  }

  if (commandName === 'resetinvites') {
    if (!requireAdmin()) return;
    const user = interaction.options.getUser('user');
    if (!invitesDB[interaction.guildId]) invitesDB[interaction.guildId] = {};
    if (user) {
      invitesDB[interaction.guildId][user.id] = 0;
      saveJSON(INVITES_FILE, invitesDB);
      return interaction.reply({ content: `♻️ Reset invites for ${user.tag}.` });
    } else {
      invitesDB[interaction.guildId] = {};
      saveJSON(INVITES_FILE, invitesDB);
      return interaction.reply({ content: `♻️ Reset invites for all members.` });
    }
  }

  if (commandName === 'inviteleaderboard') {
    const top = interaction.options.getInteger('top') || 10;
    const guildData = invitesDB[interaction.guildId] || {};
    const sorted = Object.entries(guildData).sort((a, b) => b[1] - a[1]).slice(0, top);

    if (sorted.length === 0) {
      return interaction.reply({ content: '📉 No invites recorded yet!' });
    }

    const leaderboard = sorted.map(([id, count], i) => `**${i + 1}.** <@${id}> — ${count} invite(s)`).join('\\n');
    return interaction.reply({ content: `🏆 **Top ${top} Inviters:**\\n${leaderboard}` });
  }
});

process.on('SIGINT', () => {
  console.log('🛑 Shutting down...');
  saveJSON(INVITES_FILE, invitesDB);
  process.exit();
});

client.login(TOKEN);
