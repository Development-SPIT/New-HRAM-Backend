import * as React from 'react';
import {
  Html,
  Head,
  Preview,
  Body,
  Container,
  Section,
  Text,
  Hr,
  Button,
} from '@react-email/components';

export function NewUserInvitationResetAdminPassEmail({
  name,
  inviter,
  companyName,
  companyLogo,
  mailReply,
  inviteUrl,
  username,
  password,
}: {
  name: string;
  inviter: string;
  companyName: string;
  companyLogo?: string;
  mailReply: string;
  inviteUrl: string;
  username: string;
  password: string;
}) {

  return (
    <Html>
      <Head />
      <Preview>🔐 Set your {companyName} password</Preview>

      <Body style={styles.body}>
        <Container style={styles.container}>
          <Section style={styles.header}>
            <Text style={styles.companyName}>{companyName}</Text>
            <Hr style={styles.divider} />
          </Section>

          <Section style={styles.section}>
            <Text style={styles.greeting}>👋 Dear {name},</Text>

            <Text style={styles.message}>
              Your account on {companyName} has been reset by {inviter}. To
              continue, please set a new password using the button below.
            </Text>

            <Text style={styles.greeting}>Your account username: {username},</Text>

            {/* Credentials intentionally not shared for security */}

            <Button href={inviteUrl} style={styles.button}>
              Set New Password
            </Button>
          </Section>

          <Section style={styles.footerSection}>
            <Hr style={styles.divider} />
            <Text style={styles.footer}>
              Thanks for trusting {companyName}! 🚀
            </Text>
            <Text style={styles.support}>
              If you have any questions, contact us at{' '}
              <a href={`mailto:${mailReply}`}>{mailReply}</a>
            </Text>
            <Text style={styles.disclaimer}>
              This is a system-generated email, please do not reply.
            </Text>
          </Section>
        </Container>
      </Body>
    </Html>
  );
}

const styles: Record<string, React.CSSProperties> = {
  body: {
    backgroundColor: '#f9f9f9',
    fontFamily: 'Arial, sans-serif',
    padding: '20px',
  },
  container: {
    maxWidth: '600px',
    margin: 'auto',
    backgroundColor: '#ffffff',
    padding: '20px',
    borderRadius: '10px',
    boxShadow: '0 6px 12px rgba(0,0,0,0.1)',
  },
  header: { textAlign: 'center', paddingBottom: '15px' },
  companyName: { fontSize: '22px', fontWeight: 'bold', color: '#333' },
  divider: { borderTop: '1px solid #ddd', margin: '15px 0' },
  section: { textAlign: 'center', padding: '10px 0' },
  greeting: {
    fontSize: '18px',
    fontWeight: 'bold',
    marginBottom: '10px',
    color: '#444',
  },
  message: { fontSize: '16px', marginBottom: '8px', color: '#555' },
  note: { fontSize: '14px', marginTop: '10px', color: '#666' },
  credentials: { fontSize: '16px', margin: '15px 0', color: '#222' },
  button: {
    backgroundColor: '#365CCE',
    color: '#fff',
    padding: '10px 20px',
    fontSize: '16px',
    borderRadius: '8px',
    textDecoration: 'none',
    display: 'inline-block',
    marginTop: '10px',
  },
  footerSection: { textAlign: 'center', marginTop: '20px' },
  footer: {
    fontSize: '16px',
    fontWeight: 'bold',
    marginTop: '15px',
    color: '#444',
  },
  support: { fontSize: '14px', color: '#666', marginBottom: '8px' },
  disclaimer: { fontSize: '12px', color: '#999', marginTop: '10px' },
};
